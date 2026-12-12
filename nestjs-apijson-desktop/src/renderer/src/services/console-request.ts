export interface ConsoleRequestResult {
  httpStatus: number
  elapsedMs: number
  requestId: string
  bodyText: string
  body: unknown
}

import { buildApiBaseUrl } from '@shared/server-status'

const REQUEST_ID_HEADER = 'x-apijson-request-id'

/**
 * 拼接调试台请求地址。服务配置了全局前缀时端点挂在 <接口根地址>/<端点> 下，
 * 前缀首尾与基地址尾部的多余斜杠都会被去掉；空前缀保持 <基地址>/<端点>
 */
export function buildConsoleUrl(baseUrl: string, endpoint: string, globalPrefix = ''): string {
  return `${buildApiBaseUrl(baseUrl, globalPrefix)}/${endpoint}`
}

export async function sendConsoleRequest(
  baseUrl: string,
  endpoint: string,
  bodyText: string,
  token: string | null,
  globalPrefix = '',
): Promise<ConsoleRequestResult> {
  const startedAt = Date.now()
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) {
    headers.authorization = `Bearer ${token}`
  }
  let response: Response
  try {
    response = await fetch(buildConsoleUrl(baseUrl, endpoint, globalPrefix), {
      method: 'POST',
      headers,
      body: bodyText,
    })
  } catch (error) {
    throw new Error(`请求发送失败：${error instanceof Error ? error.message : String(error)}`)
  }
  const elapsedMs = Date.now() - startedAt
  const requestId = response.headers.get(REQUEST_ID_HEADER) ?? ''
  const responseText = await response.text()
  let body: unknown
  try {
    body = JSON.parse(responseText)
  } catch {
    body = undefined
  }
  return {
    httpStatus: response.status,
    elapsedMs,
    requestId,
    bodyText: responseText,
    body,
  }
}
