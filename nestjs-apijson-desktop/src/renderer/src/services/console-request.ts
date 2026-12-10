export interface ConsoleRequestResult {
  httpStatus: number
  elapsedMs: number
  requestId: string
  bodyText: string
  body: unknown
}

const REQUEST_ID_HEADER = 'x-apijson-request-id'

export async function sendConsoleRequest(
  baseUrl: string,
  endpoint: string,
  bodyText: string,
  token: string | null,
): Promise<ConsoleRequestResult> {
  const startedAt = Date.now()
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) {
    headers.authorization = `Bearer ${token}`
  }
  let response: Response
  try {
    response = await fetch(`${baseUrl}/${endpoint}`, {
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
