import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { buildConsoleUrl, sendConsoleRequest } from '@renderer/services/console-request'

interface FakeResponse {
  status: number
  headers: { get(name: string): string | null }
  text: () => Promise<string>
}

const originalFetch = globalThis.fetch
const fakeFetch = vi.fn()

;(globalThis as { fetch: unknown }).fetch = fakeFetch

const makeResponse = (body: string, status: number, requestId: string | null): FakeResponse => ({
  status,
  headers: {
    get: (name: string) => (name.toLowerCase() === 'x-apijson-request-id' ? requestId : null),
  },
  text: async () => body,
})

afterEach(() => {
  vi.clearAllMocks()
})

afterAll(() => {
  ;(globalThis as { fetch: unknown }).fetch = originalFetch
})

describe('console request', () => {
  it('以 POST、JSON 头与请求体发送到指定端点并返回结果结构', async () => {
    fakeFetch.mockResolvedValueOnce(makeResponse('{"code":200,"msg":"success"}', 200, 'req-abc'))
    const result = await sendConsoleRequest(
      'http://127.0.0.1:9377',
      'gets',
      '{"User":{"id":1}}',
      'tok-1',
    )
    expect(fakeFetch).toHaveBeenCalledTimes(1)
    const [input, init] = fakeFetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(input).toBe('http://127.0.0.1:9377/gets')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer tok-1',
    })
    expect(init.body).toBe('{"User":{"id":1}}')
    expect(result.httpStatus).toBe(200)
    expect(result.requestId).toBe('req-abc')
    expect(result.body).toEqual({ code: 200, msg: 'success' })
    expect(result.bodyText).toBe('{"code":200,"msg":"success"}')
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0)
  })

  it('游客不带令牌时不发送 authorization 头', async () => {
    fakeFetch.mockResolvedValueOnce(makeResponse('{"code":407}', 200, 'req-2'))
    await sendConsoleRequest('http://127.0.0.1:9377', 'get', '{"Privacy":{"id":1}}', null)
    const init = fakeFetch.mock.calls[0][1] as RequestInit
    expect(init.headers).toEqual({ 'content-type': 'application/json' })
    expect(init.body).toBe('{"Privacy":{"id":1}}')
  })

  it('响应体不是 JSON 时 body 为 undefined 且保留原文', async () => {
    fakeFetch.mockResolvedValueOnce(makeResponse('not-json', 200, 'req-3'))
    const result = await sendConsoleRequest('http://127.0.0.1:9377', 'get', '{}', null)
    expect(result.body).toBeUndefined()
    expect(result.bodyText).toBe('not-json')
  })

  it('缺少请求标识响应头时 requestId 为空字符串', async () => {
    fakeFetch.mockResolvedValueOnce(makeResponse('{}', 200, null))
    const result = await sendConsoleRequest('http://127.0.0.1:9377', 'get', '{}', null)
    expect(result.requestId).toBe('')
  })

  it('非 200 的 HTTP 状态也原样返回', async () => {
    fakeFetch.mockResolvedValueOnce(makeResponse('{"code":406,"msg":"host rejected"}', 403, 'req-4'))
    const result = await sendConsoleRequest('http://127.0.0.1:9377', 'get', '{}', null)
    expect(result.httpStatus).toBe(403)
  })

  it('fetch 失败时抛出带可读文案的错误', async () => {
    fakeFetch.mockRejectedValueOnce(new Error('boom ECONNREFUSED'))
    await expect(
      sendConsoleRequest('http://127.0.0.1:9377', 'get', '{}', null),
    ).rejects.toThrow('请求发送失败：boom ECONNREFUSED')
  })

  it('配置了全局前缀时，请求地址带上前缀', async () => {
    fakeFetch.mockResolvedValue(makeResponse('{"code":200}', 200, 'req-5'))
    await sendConsoleRequest('http://127.0.0.1:9377', 'get', '{}', null, 'api')
    expect((fakeFetch.mock.calls[0] as unknown as [string])[0]).toBe('http://127.0.0.1:9377/api/get')

    await sendConsoleRequest('http://127.0.0.1:9377', 'gets', '{}', null, '/v1/')
    expect((fakeFetch.mock.calls[1] as unknown as [string])[0]).toBe('http://127.0.0.1:9377/v1/gets')
  })

  it('请求地址拼接：去掉基地址尾部与前缀首尾的多余斜杠，空前缀保持原样', () => {
    expect(buildConsoleUrl('http://127.0.0.1:5000/', 'get', '')).toBe('http://127.0.0.1:5000/get')
    expect(buildConsoleUrl('http://127.0.0.1:5000', 'get', 'api')).toBe('http://127.0.0.1:5000/api/get')
    expect(buildConsoleUrl('http://127.0.0.1:5000//', 'post', '//a/b//')).toBe('http://127.0.0.1:5000/a/b/post')
  })
})
