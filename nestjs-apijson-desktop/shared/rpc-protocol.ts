export const RPC_CHANNEL_TYPE = 'apijson:rpc-channel'

export interface RpcRequest {
  id: number
  method: string
  params?: unknown
}

export type RpcResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: { code: string; message: string } }

export interface RpcEvent {
  event: string
  payload: unknown
}

export interface AdminErrorShape {
  code: string
  message: string
}

export class RpcError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'RpcError'
    this.code = code
  }
}

export interface RpcTransport {
  postMessage(data: unknown): void
  onMessage(handler: (data: unknown) => void): void
}

type PendingCall = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | undefined
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

export function toAdminError(error: unknown): AdminErrorShape {
  if (isRecord(error) && typeof error.code === 'string' && typeof error.message === 'string') {
    return { code: error.code, message: error.message }
  }
  if (error instanceof Error) {
    return { code: 'INTERNAL_ERROR', message: error.message }
  }
  return { code: 'INTERNAL_ERROR', message: String(error) }
}

export class RpcClient {
  private nextId = 1
  private readonly pending = new Map<number, PendingCall>()
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>()
  private closed = false

  constructor(private readonly transport: RpcTransport) {
    transport.onMessage((data) => this.receive(data))
  }

  call<T = unknown>(method: string, params?: unknown, timeoutMs = 30000): Promise<T> {
    if (this.closed) {
      return Promise.reject(new RpcError('RPC_CLOSED', '通信通道已关闭'))
    }
    const id = this.nextId
    this.nextId += 1
    const frame: RpcRequest = { id, method, params }
    return new Promise<T>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id)
              reject(new RpcError('RPC_TIMEOUT', `调用 ${method} 超时`))
            }, timeoutMs)
          : undefined
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      })
      try {
        this.transport.postMessage(frame)
      } catch (error) {
        if (timer) clearTimeout(timer)
        this.pending.delete(id)
        reject(new RpcError('RPC_SEND_FAILED', error instanceof Error ? error.message : String(error)))
      }
    })
  }

  on<T = unknown>(event: string, handler: (payload: T) => void): () => void {
    const set = this.listeners.get(event) ?? new Set<(payload: unknown) => void>()
    set.add(handler as (payload: unknown) => void)
    this.listeners.set(event, set)
    return () => {
      set.delete(handler as (payload: unknown) => void)
    }
  }

  close(reason = '通信通道已关闭'): void {
    if (this.closed) return
    this.closed = true
    for (const [id, call] of this.pending) {
      if (call.timer) clearTimeout(call.timer)
      this.pending.delete(id)
      call.reject(new RpcError('RPC_CLOSED', reason))
    }
    this.listeners.clear()
  }

  private receive(data: unknown): void {
    if (!isRecord(data)) return
    if (typeof data.id === 'number' && typeof data.ok === 'boolean') {
      const call = this.pending.get(data.id)
      if (!call) return
      this.pending.delete(data.id)
      if (call.timer) clearTimeout(call.timer)
      if (data.ok) {
        call.resolve(data.result)
      } else {
        const error = isRecord(data.error) ? data.error : {}
        call.reject(
          new RpcError(
            typeof error.code === 'string' ? error.code : 'UNKNOWN_ERROR',
            typeof error.message === 'string' ? error.message : '未知错误',
          ),
        )
      }
      return
    }
    if (typeof data.event === 'string') {
      const set = this.listeners.get(data.event)
      if (!set) return
      for (const handler of [...set]) {
        try {
          handler(data.payload)
        } catch {
          continue
        }
      }
    }
  }
}

export type RpcHandler = (method: string, params: unknown) => unknown | Promise<unknown>

export class RpcHost {
  private readonly handlers = new Map<string, RpcHandler>()
  private fallback: RpcHandler | null = null

  constructor(private readonly transport: RpcTransport) {
    transport.onMessage((data) => void this.receive(data))
  }

  handle(method: string, handler: (params: unknown) => unknown | Promise<unknown>): void {
    this.handlers.set(method, (_method, params) => handler(params))
  }

  setFallback(handler: (method: string, params: unknown) => unknown | Promise<unknown>): void {
    this.fallback = handler
  }

  emit(event: string, payload: unknown): void {
    const frame: RpcEvent = { event, payload }
    this.transport.postMessage(frame)
  }

  private async receive(data: unknown): Promise<void> {
    if (!isRecord(data) || typeof data.id !== 'number' || typeof data.method !== 'string') return
    let response: RpcResponse
    const handler = this.handlers.get(data.method) ?? this.fallback
    if (!handler) {
      response = {
        id: data.id,
        ok: false,
        error: { code: 'UNKNOWN_METHOD', message: `未知方法: ${data.method}` },
      }
    } else {
      try {
        response = { id: data.id, ok: true, result: await handler(data.method, data.params) }
      } catch (error) {
        response = { id: data.id, ok: false, error: toAdminError(error) }
      }
    }
    this.transport.postMessage(response)
  }
}

export function createLoopbackTransport(): {
  client: RpcTransport
  server: RpcTransport
} {
  let clientSide: ((data: unknown) => void) | null = null
  let serverSide: ((data: unknown) => void) | null = null
  const client: RpcTransport = {
    postMessage: (data) => queueMicrotask(() => serverSide?.(data)),
    onMessage: (handler) => {
      clientSide = handler
    },
  }
  const server: RpcTransport = {
    postMessage: (data) => queueMicrotask(() => clientSide?.(data)),
    onMessage: (handler) => {
      serverSide = handler
    },
  }
  return { client, server }
}
