export interface IpcSuccess<T> {
  ok: true
  value: T
}

export interface IpcFailure {
  ok: false
  error: { code: string; message: string }
}

export type IpcEnvelope<T> = IpcSuccess<T> | IpcFailure

const DEFAULT_ERROR_CODE = 'IPC_ERROR'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

export function toIpcError(error: unknown): { code: string; message: string } {
  if (isRecord(error) && 'message' in error) {
    const code = typeof error.code === 'string' && error.code.length > 0 ? error.code : DEFAULT_ERROR_CODE
    const message = error.message instanceof Error ? error.message.message : String(error.message)
    return { code, message }
  }
  if (typeof error === 'string') {
    return { code: DEFAULT_ERROR_CODE, message: error }
  }
  return { code: DEFAULT_ERROR_CODE, message: JSON.stringify(error) }
}

export async function runIpcHandler<T>(handler: () => T | Promise<T>): Promise<IpcEnvelope<T>> {
  try {
    return { ok: true, value: await handler() }
  } catch (error) {
    return { ok: false, error: toIpcError(error) }
  }
}

export function isIpcEnvelope(value: unknown): value is IpcEnvelope<unknown> {
  return isRecord(value) && typeof value.ok === 'boolean'
}

export function unwrapIpcEnvelope<T>(envelope: IpcEnvelope<T>): T {
  if (envelope.ok) {
    return envelope.value
  }
  throw Object.assign(new Error(envelope.error.message), { code: envelope.error.code })
}
