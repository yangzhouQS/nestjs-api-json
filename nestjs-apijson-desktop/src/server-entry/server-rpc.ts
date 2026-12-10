import { isAdminMethod } from '@shared/admin-protocol'
import { RpcHost } from '@shared/rpc-protocol'
import type { ConnectionConfig, ServerLogEntry, ServerModule, StartedServer } from '@shared/server-contract'

export interface StartParams {
  env?: Record<string, string>
  corsOrigins?: string[]
  globalPrefix?: string
  port?: number
}

export interface ServerEntryDependencies {
  loadModule: () => ServerModule | Promise<ServerModule>
  setEnv: (env: Record<string, string>) => void
  onLog: (entry: ServerLogEntry) => void
  exit: (code: number) => void
  scheduleExit?: (callback: () => void) => void
}

const unknownMethod = (method: string): Error =>
  Object.assign(new Error(`未知方法: ${method}`), { code: 'UNKNOWN_METHOD' })

export function attachServerHandlers(host: RpcHost, deps: ServerEntryDependencies): void {
  let started: StartedServer | null = null
  let starting: Promise<StartedServer> | null = null

  const boot = (params: StartParams): Promise<StartedServer> => {
    if (started) return Promise.resolve(started)
    if (!starting) {
      starting = (async () => {
        deps.setEnv(params.env ?? {})
        const serverModule = await deps.loadModule()
        const server = await serverModule.createServer({
          host: '127.0.0.1',
          port: params.port ?? 0,
          globalPrefix: params.globalPrefix ?? '',
          corsOrigins: params.corsOrigins ?? false,
          allowedHosts: [],
          swagger: true,
          log: deps.onLog,
        })
        started = server
        return server
      })()
      starting.catch(() => {
        if (!started) starting = null
      })
    }
    return starting
  }

  host.handle('db.testConnection', async (params) => {
    const serverModule = await deps.loadModule()
    return serverModule.testConnectionWith((params ?? {}) as ConnectionConfig)
  })
  host.handle('start', async (params) => {
    const server = await boot((params ?? {}) as StartParams)
    return { baseUrl: server.baseUrl, port: server.port }
  })
  host.handle('server.shutdown', async () => {
    const server = started
    started = null
    starting = null
    if (server) await server.close()
    const schedule = deps.scheduleExit ?? ((callback: () => void) => setTimeout(callback, 50))
    schedule(() => deps.exit(0))
    return { ok: true }
  })
  host.setFallback((method, params) => {
    if (!isAdminMethod(method)) throw unknownMethod(method)
    if (!started?.admin) {
      throw Object.assign(new Error('服务端未启用管理通道'), { code: 'ADMIN_UNAVAILABLE' })
    }
    return started.admin.call(method, params)
  })
}
