import { RpcClient, RpcError } from '@shared/rpc-protocol'
import type { ServerLogEntry } from '@shared/server-contract'
import type { ServerStatus } from '@shared/server-status'

export interface SupervisorProcess {
  pid?: number
  on(event: 'exit', listener: (code: number) => void): void
  kill(): void
}

export interface SupervisorSession {
  process: SupervisorProcess
  call<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T>
  onLog(handler: (entry: ServerLogEntry) => void): void
}

export interface SupervisorDependencies {
  spawn: () => SupervisorSession
  preflightParams: () => unknown
  startParams: () => unknown
  describeDataSource?: () => string | undefined
  /** 服务当前使用的全局前缀（随状态下发，调试台据此拼接接口地址） */
  describeGlobalPrefix?: () => string | undefined
  onServerLog?: (entry: ServerLogEntry) => void
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

interface ConnectionTestResult {
  ok: boolean
  message?: string
}

interface StartResult {
  baseUrl: string
  port: number
}

export const RESTART_DELAYS_MS = [1000, 2000, 4000]
export const STABLE_UPTIME_MS = 30000
export const SHUTDOWN_GRACE_MS = 3000
export const SHUTDOWN_RESPONSE_TIMEOUT_MS = 2000
export const PREFLIGHT_TIMEOUT_MS = 15000
export const START_TIMEOUT_MS = 60000

type TimerSetter = (callback: () => void, ms: number) => unknown
type TimerClearer = (handle: unknown) => void

const defaultSetTimer: TimerSetter = (callback, ms) => setTimeout(callback, ms)
const defaultClearTimer: TimerClearer = (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)

const describeError = (error: unknown): string => {
  if (error instanceof RpcError) return `${error.message}（${error.code}）`
  return error instanceof Error ? error.message : String(error)
}

export class ServerSupervisor {
  private status: ServerStatus = { state: 'stopped' }
  private readonly listeners = new Set<(status: ServerStatus) => void>()
  private session: SupervisorSession | null = null
  private generation = 0
  private crashes = 0
  private restartTimer: unknown
  private launching = false
  private operation: Promise<unknown> | null = null
  private readonly setTimer: TimerSetter
  private readonly clearTimer: TimerClearer

  constructor(private readonly deps: SupervisorDependencies) {
    this.setTimer = deps.setTimer ?? defaultSetTimer
    this.clearTimer = deps.clearTimer ?? defaultClearTimer
  }

  getStatus(): ServerStatus {
    return { ...this.status }
  }

  onStatus(listener: (status: ServerStatus) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  start(): Promise<ServerStatus> {
    this.crashes = 0
    return this.serialize(() => this.launch())
  }

  stop(): Promise<ServerStatus> {
    return this.serialize(() => this.shutdown())
  }

  restart(): Promise<ServerStatus> {
    return this.serialize(async () => {
      await this.shutdown()
      return this.launch()
    })
  }

  callAdmin<T = unknown>(method: string, params?: unknown): Promise<T> {
    const session = this.session
    if (!session || this.status.state !== 'running') {
      return Promise.reject(new RpcError('SERVER_NOT_RUNNING', '服务未运行'))
    }
    return session.call<T>(method, params, START_TIMEOUT_MS)
  }

  async testConnection(params?: unknown): Promise<unknown> {
    const live = this.session
    if (live && this.status.state === 'running') {
      return live.call('db.testConnection', params, PREFLIGHT_TIMEOUT_MS)
    }
    const temporary = this.deps.spawn()
    try {
      return await temporary.call('db.testConnection', params, PREFLIGHT_TIMEOUT_MS)
    } finally {
      temporary.process.kill()
    }
  }

  private serialize(run: () => Promise<ServerStatus>): Promise<ServerStatus> {
    const next = this.operation ? this.operation.then(run, run) : run()
    this.operation = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  private async launch(force = false): Promise<ServerStatus> {
    if (this.launching) return this.getStatus()
    const busy = this.status.state === 'running' || this.status.state === 'starting'
    if (!force && busy) return this.getStatus()
    this.launching = true
    try {
      return await this.launchInner()
    } finally {
      this.launching = false
    }
  }

  private async launchInner(): Promise<ServerStatus> {
    const generation = ++this.generation
    this.set('starting', {
      dbSummary: this.deps.describeDataSource?.(),
      globalPrefix: this.deps.describeGlobalPrefix?.(),
    })
    let session: SupervisorSession
    try {
      session = this.deps.spawn()
    } catch (error) {
      this.set('error', { lastError: `无法启动服务进程：${describeError(error)}` })
      return this.getStatus()
    }
    this.session = session
    session.process.on('exit', (code) => this.handleExit(generation, code))
    session.onLog((entry) => this.deps.onServerLog?.(entry))
    try {
      const check = await session.call<ConnectionTestResult>(
        'db.testConnection',
        this.deps.preflightParams(),
        PREFLIGHT_TIMEOUT_MS,
      )
      if (generation !== this.generation) return this.getStatus()
      if (!check || !check.ok) {
        await this.terminate()
        this.set('error', { lastError: `数据源预检失败：${check?.message || '未知原因'}` })
        return this.getStatus()
      }
      const info = await session.call<StartResult>('start', this.deps.startParams(), START_TIMEOUT_MS)
      if (generation !== this.generation) return this.getStatus()
      if (!info || typeof info.baseUrl !== 'string' || typeof info.port !== 'number') {
        throw new Error('服务入口返回的启动结果不完整')
      }
      this.set('running', { baseUrl: info.baseUrl, port: info.port, startedAt: Date.now() })
    } catch (error) {
      if (generation !== this.generation) return this.getStatus()
      await this.terminate()
      this.set('error', { lastError: `服务启动失败：${describeError(error)}` })
    }
    return this.getStatus()
  }

  private async shutdown(): Promise<ServerStatus> {
    const session = this.session
    this.generation += 1
    this.clearRestartTimer()
    if (!session) {
      if (this.status.state !== 'stopped') this.set('stopped')
      return this.getStatus()
    }
    this.set('stopping')
    const exited = new Promise<void>((resolve) => {
      session.process.on('exit', () => resolve())
    })
    try {
      await session.call('server.shutdown', undefined, SHUTDOWN_RESPONSE_TIMEOUT_MS)
    } catch {
      return this.awaitExit(session, exited)
    }
    return this.awaitExit(session, exited)
  }

  private async awaitExit(session: SupervisorSession, exited: Promise<void>): Promise<ServerStatus> {
    const outcome = await Promise.race([
      exited.then(() => 'exited' as const),
      this.wait(SHUTDOWN_GRACE_MS).then(() => 'timeout' as const),
    ])
    if (outcome === 'timeout') session.process.kill()
    this.session = null
    this.set('stopped')
    return this.getStatus()
  }

  private async terminate(): Promise<void> {
    const session = this.session
    this.generation += 1
    this.session = null
    if (!session) return
    const exited = new Promise<void>((resolve) => {
      session.process.on('exit', () => resolve())
    })
    session.process.kill()
    await Promise.race([exited, this.wait(1500)])
  }

  private handleExit(generation: number, code: number): void {
    if (generation !== this.generation) return
    this.generation += 1
    this.session = null
    const state = this.status.state
    if (state === 'stopping' || state === 'stopped' || state === 'error') return
    // 只有“稳定运行过一段时间之后”的崩溃才重置计数。启动阶段没有 startedAt，
    // 若把缺失当成 0 会让判断恒真，进程反复崩溃于启动期时会以最短间隔无限重启，永远到不了 crashed
    if (this.status.startedAt !== undefined && Date.now() - this.status.startedAt >= STABLE_UPTIME_MS) {
      this.crashes = 0
    }
    if (this.crashes >= RESTART_DELAYS_MS.length) {
      this.set('crashed', {
        lastError: `服务意外退出（退出码 ${code}），自动重启 ${this.crashes} 次后仍然失败`,
      })
      return
    }
    const delay = RESTART_DELAYS_MS[this.crashes]
    this.crashes += 1
    this.set('starting', {
      lastError: `服务意外退出（退出码 ${code}），${Math.round(delay / 1000)} 秒后自动重启`,
    })
    this.restartTimer = this.setTimer(() => {
      this.restartTimer = undefined
      void this.launch(true)
    }, delay)
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.setTimer(() => resolve(), ms)
    })
  }

  private clearRestartTimer(): void {
    if (this.restartTimer !== undefined) {
      this.clearTimer(this.restartTimer)
      this.restartTimer = undefined
    }
  }

  private set(state: ServerStatus['state'], patch: Partial<ServerStatus> = {}): void {
    const previous = this.status
    const keep =
      state === 'running' || state === 'stopping'
        ? {
            baseUrl: previous.baseUrl,
            port: previous.port,
            dbSummary: previous.dbSummary,
            globalPrefix: previous.globalPrefix,
            startedAt: previous.startedAt,
          }
        : { dbSummary: previous.dbSummary, globalPrefix: previous.globalPrefix }
    this.status = { state, ...keep, ...patch }
    for (const listener of [...this.listeners]) listener(this.getStatus())
  }
}
