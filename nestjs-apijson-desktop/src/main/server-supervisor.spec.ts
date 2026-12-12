import { describe, expect, it } from 'vitest'
import type { ServerLogEntry } from '@shared/server-contract'
import {
  RESTART_DELAYS_MS,
  ServerSupervisor,
  type SupervisorDependencies,
  type SupervisorSession,
} from './server-supervisor'

class FakeSession implements SupervisorSession {
  readonly calls: Array<{ method: string; params: unknown }> = []
  readonly responses = new Map<string, unknown>()
  readonly exitListeners: Array<(code: number) => void> = []
  readonly logHandlers: Array<(entry: ServerLogEntry) => void> = []
  killed = false
  private readonly pending: Array<() => void> = []

  readonly process = {
    on: (_event: 'exit', listener: (code: number) => void): void => {
      this.exitListeners.push(listener)
    },
    kill: (): void => {
      this.killed = true
      this.emitExit(0)
    },
  }

  constructor() {
    this.responses.set('db.testConnection', { ok: true, version: '3.50.4' })
    this.responses.set('start', { baseUrl: 'http://127.0.0.1:50123', port: 50123 })
    this.responses.set('server.shutdown', { ok: true })
  }

  call<T>(method: string, params?: unknown): Promise<T> {
    this.calls.push({ method, params })
    const response = this.responses.get(method)
    if (typeof response === 'function') {
      return new Promise<T>((resolve, reject) => {
        const abandon = (): void => reject(new Error('通信通道已关闭'))
        this.pending.push(abandon)
        response(params).then(
          (value: T) => {
            this.pending.splice(this.pending.indexOf(abandon), 1)
            resolve(value)
          },
          (error: unknown) => {
            this.pending.splice(this.pending.indexOf(abandon), 1)
            reject(error instanceof Error ? error : new Error(String(error)))
          },
        )
      })
    }
    return Promise.resolve(response as T)
  }

  onLog(handler: (entry: ServerLogEntry) => void): void {
    this.logHandlers.push(handler)
  }

  respond(method: string, response: unknown): void {
    this.responses.set(method, response)
  }

  emitExit(code: number): void {
    for (const listener of [...this.exitListeners]) listener(code)
  }

  disconnect(): void {
    for (const reject of this.pending.splice(0)) reject()
  }
}

function createFakeTimers() {
  let queue: Array<{ callback: () => void; ms: number; id: number }> = []
  let nextId = 1
  return {
    setTimer: (callback: () => void, ms: number): unknown => {
      nextId += 1
      queue.push({ callback, ms, id: nextId })
      return nextId
    },
    clearTimer: (handle: unknown): void => {
      queue = queue.filter((item) => item.id !== handle)
    },
    runAll: (): void => {
      const pending = queue.splice(0).sort((left, right) => left.ms - right.ms)
      for (const item of pending) item.callback()
    },
  }
}

function createHarness(overrides: Partial<SupervisorDependencies> = {}) {
  const timers = createFakeTimers()
  const sessions: FakeSession[] = []
  const serverLogs: ServerLogEntry[] = []
  const supervisor = new ServerSupervisor({
    spawn: () => {
      const session = new FakeSession()
      sessions.push(session)
      return session
    },
    preflightParams: () => ({ type: 'sqlite', storage: ':memory:' }),
    startParams: () => ({ env: { DB_TYPE: 'sqlite' } }),
    describeDataSource: () => 'SQLite：演示库',
    onServerLog: (entry) => serverLogs.push(entry),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    ...overrides,
  })
  return { supervisor, sessions, timers, serverLogs }
}

const flush = async (rounds = 8): Promise<void> => {
  for (let round = 0; round < rounds; round += 1) await Promise.resolve()
}

describe('服务监督器', () => {
  it('启动时先预检再下发 start，成功后进入 running', async () => {
    const { supervisor, sessions } = createHarness()
    const states: string[] = []
    supervisor.onStatus((status) => states.push(status.state))
    const status = await supervisor.start()
    expect(status).toMatchObject({
      state: 'running',
      baseUrl: 'http://127.0.0.1:50123',
      port: 50123,
      dbSummary: 'SQLite：演示库',
    })
    expect(typeof status.startedAt).toBe('number')
    expect(states).toEqual(['starting', 'running'])
    expect(sessions).toHaveLength(1)
    expect(sessions[0].calls.map((call) => call.method)).toEqual(['db.testConnection', 'start'])
  })

  it('预检失败时进入 error 并结束服务进程', async () => {
    const { supervisor, sessions } = createHarness({
      spawn: () => {
        const session = new FakeSession()
        session.respond('db.testConnection', { ok: false, message: '无法连接 MySQL' })
        sessions.push(session)
        return session
      },
    })
    const status = await supervisor.start()
    expect(status.state).toBe('error')
    expect(status.lastError).toContain('无法连接 MySQL')
    expect(sessions[0].killed).toBe(true)
    expect(sessions[0].calls.map((call) => call.method)).toEqual(['db.testConnection'])
  })

  it('服务未运行时管理方法调用被拒绝', async () => {
    const { supervisor } = createHarness()
    await expect(supervisor.callAdmin('cache.stats')).rejects.toMatchObject({ code: 'SERVER_NOT_RUNNING' })
  })

  it('运行中可以调用管理方法，参数透传', async () => {
    const { supervisor, sessions } = createHarness()
    await supervisor.start()
    sessions[0].respond('cache.stats', { entries: 3, hits: 1, misses: 2 })
    await expect(supervisor.callAdmin('cache.stats')).resolves.toEqual({ entries: 3, hits: 1, misses: 2 })
  })

  it('服务端日志经 onServerLog 送出', async () => {
    const { supervisor, sessions, serverLogs } = createHarness()
    await supervisor.start()
    sessions[0].logHandlers[0]({ time: 1, level: 'debug', scope: 'DatabaseService', message: '执行SQL语句' })
    expect(serverLogs).toHaveLength(1)
    expect(serverLogs[0].scope).toBe('DatabaseService')
  })

  it('状态里带上服务使用的全局前缀，调试台据此拼接接口地址', async () => {
    const { supervisor } = createHarness({ describeGlobalPrefix: () => 'api' })
    const status = await supervisor.start()
    expect(status.state).toBe('running')
    expect(status.globalPrefix).toBe('api')
  })

  it('运行中意外退出会自动重启，三次仍失败后进入 crashed', async () => {
    const { supervisor, sessions, timers } = createHarness()
    await supervisor.start()
    for (let attempt = 0; attempt < RESTART_DELAYS_MS.length; attempt += 1) {
      sessions[sessions.length - 1].emitExit(1)
      await flush()
      expect(supervisor.getStatus().state).toBe('starting')
      expect(supervisor.getStatus().lastError).toContain('自动重启')
      timers.runAll()
      await flush()
      expect(supervisor.getStatus().state).toBe('running')
    }
    expect(sessions).toHaveLength(4)
    sessions[sessions.length - 1].emitExit(1)
    await flush()
    expect(supervisor.getStatus()).toMatchObject({ state: 'crashed' })
    expect(supervisor.getStatus().lastError).toContain('自动重启 3 次')
    expect(sessions[3].killed).toBe(false)
  })

  it('预检阶段的意外退出同样计入重启', async () => {
    const { supervisor, sessions, timers } = createHarness()
    const starting = supervisor.start()
    await flush()
    sessions[0].respond('db.testConnection', () => new Promise(() => undefined))
    sessions[0].emitExit(1)
    sessions[0].disconnect()
    await flush()
    expect(supervisor.getStatus().state).toBe('starting')
    timers.runAll()
    await flush()
    await starting
    expect(supervisor.getStatus().state).toBe('running')
    expect(sessions).toHaveLength(2)
  })

  it('启动阶段反复崩溃时重启有上限：三次后进入 crashed，不再继续拉起', async () => {
    // 每个会话都卡在预检阶段，随后进程退出：模拟服务进程在启动阶段反复崩溃
    const { supervisor, sessions, timers } = createHarness({
      spawn: () => {
        const session = new FakeSession()
        session.respond('db.testConnection', () => new Promise(() => undefined))
        sessions.push(session)
        return session
      },
    })
    const crashDuringStartup = async () => {
      const session = sessions[sessions.length - 1]
      session.emitExit(1)
      session.disconnect()
      await flush()
    }

    const starting = supervisor.start()
    await flush()
    await crashDuringStartup()
    expect(supervisor.getStatus().state).toBe('starting')

    for (let attempt = 0; attempt < RESTART_DELAYS_MS.length; attempt += 1) {
      timers.runAll()
      await flush()
      await crashDuringStartup()
    }
    await starting

    expect(supervisor.getStatus().state).toBe('crashed')
    expect(sessions).toHaveLength(RESTART_DELAYS_MS.length + 1)
    timers.runAll()
    await flush()
    expect(sessions).toHaveLength(RESTART_DELAYS_MS.length + 1)
  })

  it('stop 调用 shutdown 并等待进程退出，不强制结束', async () => {
    const { supervisor, sessions } = createHarness()
    await supervisor.start()
    sessions[0].respond('server.shutdown', () => {
      sessions[0].emitExit(0)
      return Promise.resolve({ ok: true })
    })
    const status = await supervisor.stop()
    expect(status.state).toBe('stopped')
    expect(sessions[0].killed).toBe(false)
    expect(sessions[0].calls.map((call) => call.method)).toContain('server.shutdown')
  })

  it('shutdown 没有响应时，宽限期过后强制结束进程', async () => {
    const { supervisor, sessions, timers } = createHarness()
    await supervisor.start()
    sessions[0].respond('server.shutdown', () => Promise.reject(new Error('通道已关闭')))
    const stopping = supervisor.stop()
    await flush()
    expect(supervisor.getStatus().state).toBe('stopping')
    timers.runAll()
    await flush()
    await stopping
    expect(sessions[0].killed).toBe(true)
    expect(supervisor.getStatus().state).toBe('stopped')
  })

  it('未启动时 stop 直接进入 stopped', async () => {
    const { supervisor } = createHarness()
    expect((await supervisor.stop()).state).toBe('stopped')
  })

  it('服务未运行时测试连接会临时拉起一个进程，用完即结束', async () => {
    const { supervisor, sessions } = createHarness()
    sessions[0]?.respond('db.testConnection', { ok: true, version: '3.50.4' })
    await expect(supervisor.testConnection({ type: 'sqlite', storage: ':memory:' })).resolves.toEqual({
      ok: true,
      version: '3.50.4',
    })
    expect(sessions).toHaveLength(1)
    expect(sessions[0].calls.map((call) => call.method)).toEqual(['db.testConnection'])
    expect(sessions[0].killed).toBe(true)
    expect(supervisor.getStatus().state).toBe('stopped')
  })

  it('服务运行中测试连接复用现有进程', async () => {
    const { supervisor, sessions } = createHarness()
    await supervisor.start()
    sessions[0].respond('db.testConnection', { ok: false, message: '演示用：连接失败' })
    await expect(supervisor.testConnection({ type: 'mysql' })).resolves.toEqual({
      ok: false,
      message: '演示用：连接失败',
    })
    expect(sessions).toHaveLength(1)
    expect(sessions[0].killed).toBe(false)
    expect(supervisor.getStatus().state).toBe('running')
  })

  it('restart 先停止再启动，得到新的服务进程', async () => {
    const { supervisor, sessions } = createHarness()
    await supervisor.start()
    sessions[0].respond('server.shutdown', () => {
      sessions[0].emitExit(0)
      return Promise.resolve({ ok: true })
    })
    const status = await supervisor.restart()
    expect(status.state).toBe('running')
    expect(sessions).toHaveLength(2)
  })
})
