import { describe, expect, it } from 'vitest'
import { createLoopbackTransport, RpcClient, RpcHost } from '@shared/rpc-protocol'
import type { ServerLogEntry, ServerModule, StartedServer } from '@shared/server-contract'
import { attachServerHandlers } from './server-rpc'

interface FakeModuleState {
  createOptions: Array<{ log?: (entry: ServerLogEntry) => void }>
  testConfigs: unknown[]
  closed: number
}

function createFakeModule(withAdmin = true): { serverModule: ServerModule; state: FakeModuleState } {
  const state: FakeModuleState = { createOptions: [], testConfigs: [], closed: 0 }
  const started: StartedServer = {
    app: null,
    port: 50123,
    baseUrl: 'http://127.0.0.1:50123',
    admin: withAdmin ? { call: async (method, params) => ({ method, params }) } : undefined,
    close: async () => {
      state.closed += 1
    },
  }
  const serverModule: ServerModule = {
    createServer: async (options) => {
      state.createOptions.push(options as { log?: (entry: ServerLogEntry) => void })
      return started
    },
    testConnectionWith: async (config) => {
      state.testConfigs.push(config)
      return { ok: true, version: `fake-${config.type}` }
    },
  }
  return { serverModule, state }
}

function createHarness(serverModule: ServerModule): {
  remote: RpcClient
  env: Record<string, string>
  exits: number[]
} {
  const { client, server } = createLoopbackTransport()
  const host = new RpcHost(server)
  const env: Record<string, string> = {}
  const exits: number[] = []
  attachServerHandlers(host, {
    loadModule: () => serverModule,
    setEnv: (next) => Object.assign(env, next),
    onLog: (entry) => host.emit('log', entry),
    exit: (code) => exits.push(code),
    scheduleExit: (callback) => callback(),
  })
  return { remote: new RpcClient(client), env, exits }
}

const flush = async (): Promise<void> => {
  for (let round = 0; round < 5; round += 1) await Promise.resolve()
}

describe('服务入口', () => {
  it('start 注入环境变量，并以回环地址、指定端口、空 Host 白名单启动服务', async () => {
    const { serverModule, state } = createFakeModule()
    const { remote, env } = createHarness(serverModule)
    const result = await remote.call<{ baseUrl: string; port: number }>('start', {
      env: { DB_TYPE: 'sqlite', LOCAL_ADMIN: '1' },
      corsOrigins: ['app://apijson-desktop'],
      globalPrefix: '',
      port: 0,
    })
    expect(result).toEqual({ baseUrl: 'http://127.0.0.1:50123', port: 50123 })
    expect(env).toMatchObject({ DB_TYPE: 'sqlite', LOCAL_ADMIN: '1' })
    expect(state.createOptions).toHaveLength(1)
    expect(state.createOptions[0]).toMatchObject({
      host: '127.0.0.1',
      port: 0,
      globalPrefix: '',
      allowedHosts: [],
      corsOrigins: ['app://apijson-desktop'],
      swagger: true,
    })
  })

  it('重复 start 复用已启动的服务', async () => {
    const { serverModule, state } = createFakeModule()
    const { remote } = createHarness(serverModule)
    await remote.call('start', {})
    await remote.call('start', {})
    expect(state.createOptions).toHaveLength(1)
  })

  it('管理方法转给服务端的 admin.call，参数原样传递', async () => {
    const { serverModule } = createFakeModule()
    const { remote } = createHarness(serverModule)
    await remote.call('start', {})
    await expect(remote.call('access.save', { upsert: [], remove: [] })).resolves.toEqual({
      method: 'access.save',
      params: { upsert: [], remove: [] },
    })
  })

  it('服务端未启用管理通道时返回 ADMIN_UNAVAILABLE', async () => {
    const { serverModule } = createFakeModule(false)
    const { remote } = createHarness(serverModule)
    await remote.call('start', {})
    await expect(remote.call('cache.stats')).rejects.toMatchObject({ code: 'ADMIN_UNAVAILABLE' })
  })

  it('白名单之外的方法返回 UNKNOWN_METHOD', async () => {
    const { serverModule } = createFakeModule()
    const { remote } = createHarness(serverModule)
    await expect(remote.call('fs.readFile')).rejects.toMatchObject({ code: 'UNKNOWN_METHOD' })
  })

  it('db.testConnection 转调 testConnectionWith', async () => {
    const { serverModule, state } = createFakeModule()
    const { remote } = createHarness(serverModule)
    await expect(remote.call('db.testConnection', { type: 'sqlite', storage: ':memory:' })).resolves.toEqual({
      ok: true,
      version: 'fake-sqlite',
    })
    expect(state.testConfigs).toEqual([{ type: 'sqlite', storage: ':memory:' }])
  })

  it('server.shutdown 关闭服务并安排退出', async () => {
    const { serverModule, state } = createFakeModule()
    const { remote, exits } = createHarness(serverModule)
    await remote.call('start', {})
    await expect(remote.call('server.shutdown')).resolves.toEqual({ ok: true })
    expect(state.closed).toBe(1)
    expect(exits).toEqual([0])
  })

  it('服务端日志经 log 回调以 log 事件送出', async () => {
    const { serverModule, state } = createFakeModule()
    const { remote } = createHarness(serverModule)
    const seen: ServerLogEntry[] = []
    remote.on<ServerLogEntry>('log', (entry) => seen.push(entry))
    await remote.call('start', {})
    state.createOptions[0].log?.({
      time: 1,
      level: 'debug',
      scope: 'DatabaseService',
      message: '执行SQL语句',
      requestId: 'abc',
      sql: 'SELECT 1',
      params: [],
    })
    await flush()
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ scope: 'DatabaseService', requestId: 'abc', sql: 'SELECT 1' })
  })
})
