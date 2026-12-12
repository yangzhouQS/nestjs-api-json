export type ServerState = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed' | 'error'

export interface ServerStatus {
  state: ServerState
  /** 服务监听来源，形如 http://127.0.0.1:52341（不含全局前缀） */
  baseUrl?: string
  port?: number
  /** 服务当前使用的全局前缀，空字符串表示无前缀 */
  globalPrefix?: string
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

/**
 * 接口根地址：配置了全局前缀时为 <baseUrl>/<前缀>，端点都挂在它下面。
 * 调试台发请求、界面展示与复制地址都必须用它，否则带前缀的服务会全部 404
 */
export function buildApiBaseUrl(baseUrl: string, globalPrefix = ''): string {
  const base = baseUrl.replace(/\/+$/, '')
  const prefix = globalPrefix.replace(/^\/+|\/+$/g, '')
  return prefix ? `${base}/${prefix}` : base
}
