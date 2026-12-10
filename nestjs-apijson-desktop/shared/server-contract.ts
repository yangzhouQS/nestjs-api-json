export type ServerLogLevel = 'log' | 'warn' | 'error' | 'debug'

export interface CreateServerOptions {
  host?: string
  port?: number
  globalPrefix?: string
  corsOrigins?: string[] | false
  allowedHosts?: string[] | false
  swagger?: boolean
  log?: (entry: ServerLogEntry) => void
}

export interface ServerLogEntry {
  time: number
  level: ServerLogLevel
  scope: string
  message: string
  requestId?: string
  sql?: string
  params?: unknown[]
}

export interface AdminErrorShape {
  code: string
  message: string
}

export interface AdminCaller {
  call(method: string, params?: unknown): Promise<unknown>
}

export interface StartedServer {
  app: unknown
  port: number
  baseUrl: string
  admin?: AdminCaller
  close(): Promise<void>
}

export type ConnectionConfig =
  | { type: 'sqlite'; storage: string }
  | {
      type: 'mysql'
      host: string
      port: number
      user: string
      password?: string
      database: string
      ssl?: boolean
    }

export interface ConnectionTestResult {
  ok: boolean
  version?: string
  message?: string
  willCreate?: boolean
}

export interface ServerModule {
  createServer(options?: CreateServerOptions): Promise<StartedServer>
  testConnectionWith(config: ConnectionConfig): Promise<ConnectionTestResult>
}
