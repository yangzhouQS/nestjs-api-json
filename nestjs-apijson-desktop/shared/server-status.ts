export type ServerState = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed' | 'error'

export interface ServerStatus {
  state: ServerState
  baseUrl?: string
  port?: number
  dbSummary?: string
  startedAt?: number
  lastError?: string
}

export const SERVER_STATE_TEXT: Record<ServerState, string> = {
  stopped: '已停止',
  starting: '启动中',
  running: '运行中',
  stopping: '停止中',
  crashed: '已崩溃',
  error: '启动失败',
}
