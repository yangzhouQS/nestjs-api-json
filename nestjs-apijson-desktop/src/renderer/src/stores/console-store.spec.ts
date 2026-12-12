import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { ApijsonDesktopApi } from '@shared/desktop-api'
import { useServerStore } from '@renderer/stores/server-store'
import { useConsoleStore } from '@renderer/stores/console-store'
import { CONSOLE_HISTORY_STORAGE_KEY } from '@renderer/services/console-history'

const storage = new Map<string, string>()

const storageStub = {
  getItem: (key: string): string | null => storage.get(key) ?? null,
  setItem: (key: string, value: string): void => {
    storage.set(key, value)
  },
}

const adminCall = vi.fn(async (method: string, params?: unknown) => {
  if (method === 'auth.issueToken') {
    const role = String((params as { role?: string } | undefined)?.role ?? '')
    return { token: `tok-${role.toLowerCase()}`, expiresAt: Date.now() + 3600000 }
  }
  throw new Error(`意外的管理方法：${method}`)
})

const fakeApi = { admin: { call: adminCall } } as unknown as ApijsonDesktopApi

;(globalThis as unknown as Record<string, unknown>).window = { apijson: fakeApi }
;(globalThis as { localStorage?: unknown }).localStorage = storageStub

const originalFetch = globalThis.fetch
const fakeFetch = vi.fn()

;(globalThis as { fetch: unknown }).fetch = fakeFetch

const BASE_URL = 'http://127.0.0.1:9377'

const makeFetchResponse = (body: Record<string, unknown>, requestId: string): unknown => ({
  status: 200,
  headers: {
    get: (name: string): string | null => (name === 'x-apijson-request-id' ? requestId : null),
  },
  text: async () => JSON.stringify(body),
})

const prepareRunningServer = (): void => {
  const serverStore = useServerStore()
  serverStore.status = { state: 'running', baseUrl: BASE_URL, port: 9377 }
}

beforeEach(() => {
  setActivePinia(createPinia())
  storage.clear()
  fakeFetch.mockReset()
  adminCall.mockClear()
  adminCall.mockImplementation(async (method: string, params?: unknown) => {
    if (method === 'auth.issueToken') {
      const role = String((params as { role?: string } | undefined)?.role ?? '')
      return { token: `tok-${role.toLowerCase()}`, expiresAt: Date.now() + 3600000 }
    }
    throw new Error(`意外的管理方法：${method}`)
  })
})

afterAll(() => {
  ;(globalThis as { fetch: unknown }).fetch = originalFetch
})

describe('console store', () => {
  it('初始状态是 get 端点、游客身份与默认请求体', () => {
    prepareRunningServer()
    const store = useConsoleStore()
    expect(store.endpoint).toBe('get')
    expect(store.identity.role).toBe('GUEST')
    expect(store.bodyText).toBe('{"User":{"id":1}}')
    expect(store.isBodyValid).toBe(true)
    expect(store.isDenied).toBe(false)
    expect(store.sendDisabled).toBe(false)
  })

  it('发送成功后记录响应摘要并写入历史', async () => {
    prepareRunningServer()
    fakeFetch.mockResolvedValueOnce(
      makeFetchResponse({ code: 200, msg: 'success', User: { id: 1, name: 'Tommy' } }, 'req-1'),
    )
    const store = useConsoleStore()
    await store.send()
    expect(fakeFetch).toHaveBeenCalledTimes(1)
    const [input, init] = fakeFetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(input).toBe(`${BASE_URL}/get`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"User":{"id":1}}')
    expect(init.headers).toEqual({ 'content-type': 'application/json' })
    expect(adminCall).not.toHaveBeenCalled()
    expect(store.response?.httpStatus).toBe(200)
    expect(store.response?.code).toBe(200)
    expect(store.response?.requestId).toBe('req-1')
    expect(store.response?.msg).toBe('success')
    expect(store.response?.elapsedMs).toBeGreaterThanOrEqual(0)
    expect(store.isDenied).toBe(false)
    expect(store.sendError).toBe('')
    expect(store.history).toHaveLength(1)
    expect(store.history[0].endpoint).toBe('get')
    expect(store.history[0].role).toBe('GUEST')
    expect(store.history[0].code).toBe(200)
    expect(store.history[0].httpStatus).toBe(200)
    expect(JSON.parse(storage.get(CONSOLE_HISTORY_STORAGE_KEY) ?? '[]')).toHaveLength(1)
  })

  it('服务配置了全局前缀时，请求地址带上前缀', async () => {
    prepareRunningServer()
    useServerStore().status = { state: 'running', baseUrl: BASE_URL, port: 9377, globalPrefix: 'api' }
    fakeFetch.mockResolvedValueOnce(makeFetchResponse({ code: 200, msg: 'success' }, 'req-prefix'))
    const store = useConsoleStore()
    await store.send()
    expect((fakeFetch.mock.calls[0] as unknown as [string])[0]).toBe(`${BASE_URL}/api/get`)
    expect(store.response?.code).toBe(200)
  })

  it('游客被拒时识别 407', async () => {
    prepareRunningServer()
    fakeFetch.mockResolvedValueOnce(
      makeFetchResponse({ code: 407, msg: '游客不允许访问表 Privacy 的 GET 操作' }, 'req-2'),
    )
    const store = useConsoleStore()
    store.setBodyText('{"Privacy":{"id":1}}')
    await store.send()
    expect(store.response?.code).toBe(407)
    expect(store.response?.msg).toBe('游客不允许访问表 Privacy 的 GET 操作')
    expect(store.isDenied).toBe(true)
  })

  it('已登录但权限不足时识别 403', async () => {
    prepareRunningServer()
    fakeFetch.mockResolvedValueOnce(makeFetchResponse({ code: 403, msg: '权限不足' }, 'req-3'))
    const store = useConsoleStore()
    store.setIdentity({ role: 'LOGIN', userId: 2 })
    await store.send()
    expect(store.response?.code).toBe(403)
    expect(store.isDenied).toBe(true)
    expect(store.history[0].role).toBe('LOGIN')
  })

  it('令牌按身份缓存，同一身份只取一次', async () => {
    prepareRunningServer()
    fakeFetch.mockResolvedValue(makeFetchResponse({ code: 200, msg: 'success' }, 'req-t'))
    const store = useConsoleStore()
    store.setIdentity({ role: 'OWNER', userId: 1 })
    await store.send()
    await store.send()
    const tokenCalls = adminCall.mock.calls.filter(([method]) => method === 'auth.issueToken')
    expect(tokenCalls).toHaveLength(1)
    expect(adminCall.mock.calls[0][1]).toEqual({ role: 'OWNER', id: 1 })
    const firstInit = fakeFetch.mock.calls[0][1] as RequestInit
    const secondInit = fakeFetch.mock.calls[1][1] as RequestInit
    expect(firstInit.headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer tok-owner',
    })
    expect(secondInit.headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer tok-owner',
    })
  })

  it('令牌过期后重新获取', async () => {
    prepareRunningServer()
    vi.useFakeTimers()
    try {
      adminCall.mockImplementation(async (method: string, params?: unknown) => {
        if (method === 'auth.issueToken') {
          const role = String((params as { role?: string } | undefined)?.role ?? '')
          return { token: `tok-${role.toLowerCase()}`, expiresAt: Date.now() + 2000 }
        }
        throw new Error(`意外的管理方法：${method}`)
      })
      fakeFetch.mockResolvedValue(makeFetchResponse({ code: 200, msg: 'success' }, 'req-t2'))
      const store = useConsoleStore()
      store.setIdentity({ role: 'OWNER', userId: 1 })
      await store.send()
      vi.advanceTimersByTime(60000)
      await store.send()
      const tokenCalls = adminCall.mock.calls.filter(([method]) => method === 'auth.issueToken')
      expect(tokenCalls).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('历史回填端点、请求体与身份', async () => {
    prepareRunningServer()
    fakeFetch.mockResolvedValueOnce(makeFetchResponse({ code: 200, msg: 'success' }, 'req-4'))
    const store = useConsoleStore()
    store.setEndpoint('post')
    store.setBodyText('{"Moment":{"userId":1,"content":"x"}}')
    await store.send()
    expect(store.identity.role).toBe('OWNER')
    const item = store.history[0]
    store.setEndpoint('get')
    store.setIdentity({ role: 'ADMIN', userId: 9 })
    store.restoreHistory(item)
    expect(store.endpoint).toBe('post')
    expect(store.bodyText).toBe('{"Moment":{"userId":1,"content":"x"}}')
    expect(store.identity.role).toBe('OWNER')
    expect(store.identity.userId).toBe(1)
  })

  it('端点切换时自动切换默认身份，手动改过身份后不再自动改', () => {
    const store = useConsoleStore()
    store.setEndpoint('post')
    expect(store.identity.role).toBe('OWNER')
    expect(store.identity.userId).toBe(1)
    store.setEndpoint('get')
    expect(store.identity.role).toBe('GUEST')
    store.setIdentity({ role: 'ADMIN', userId: 2 })
    store.setEndpoint('post')
    expect(store.identity.role).toBe('ADMIN')
    store.setEndpoint('gets')
    expect(store.identity.role).toBe('ADMIN')
  })

  it('服务未运行时提示先启动服务且不发起请求', async () => {
    const store = useConsoleStore()
    await store.send()
    expect(store.sendError).toBe('请先启动服务')
    expect(fakeFetch).not.toHaveBeenCalled()
    expect(adminCall).not.toHaveBeenCalled()
  })

  it('请求体不是合法 JSON 时禁止发送', async () => {
    prepareRunningServer()
    const store = useConsoleStore()
    store.setBodyText('{oops')
    expect(store.isBodyValid).toBe(false)
    expect(store.sendDisabled).toBe(true)
    await store.send()
    expect(store.sendError).toContain('JSON')
    expect(fakeFetch).not.toHaveBeenCalled()
  })

  it('应用示例请求会切换端点、请求体与身份', () => {
    const store = useConsoleStore()
    store.applyExample('游客被拒示例')
    expect(store.endpoint).toBe('get')
    expect(store.bodyText).toBe('{"Privacy":{"id":1}}')
    expect(store.identity.role).toBe('GUEST')
    store.applyExample('新增')
    expect(store.endpoint).toBe('post')
    expect(store.bodyText).toBe('{"Moment":{"userId":1,"content":"桌面版调试台新增的动态"}}')
    expect(store.identity.role).toBe('OWNER')
    expect(store.identity.userId).toBe(1)
  })

  it('清空历史后列表与存储都为空', async () => {
    prepareRunningServer()
    fakeFetch.mockResolvedValueOnce(makeFetchResponse({ code: 200, msg: 'success' }, 'req-5'))
    const store = useConsoleStore()
    await store.send()
    expect(store.history).toHaveLength(1)
    store.clearHistory()
    expect(store.history).toHaveLength(0)
    expect(JSON.parse(storage.get(CONSOLE_HISTORY_STORAGE_KEY) ?? '[]')).toHaveLength(0)
  })
})
