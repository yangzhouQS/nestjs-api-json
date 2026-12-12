import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { ApijsonDesktopApi } from '@shared/desktop-api'
import type { ServerStatus } from '@shared/server-status'
import { useServerStore } from '@renderer/stores/server-store'

const statusListeners: Array<(status: ServerStatus) => void> = []

const fakeServerApi = {
  getStatus: vi.fn(async (): Promise<ServerStatus> => ({ state: 'stopped' })),
  start: vi.fn(
    async (): Promise<ServerStatus> => ({ state: 'running', baseUrl: 'http://127.0.0.1:5000', port: 5000 }),
  ),
  stop: vi.fn(async (): Promise<ServerStatus> => ({ state: 'stopped' })),
  restart: vi.fn(async (): Promise<ServerStatus> => ({ state: 'running' })),
  onStatus: vi.fn((callback: (status: ServerStatus) => void) => {
    statusListeners.push(callback)
    return () => {
      const index = statusListeners.indexOf(callback)
      if (index >= 0) statusListeners.splice(index, 1)
    }
  }),
}

const fakeApi = { server: fakeServerApi } as unknown as ApijsonDesktopApi

;(globalThis as unknown as Record<string, unknown>).window = { apijson: fakeApi }

const pushStatus = (status: ServerStatus): void => {
  for (const listener of [...statusListeners]) listener(status)
}

describe('server store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    statusListeners.length = 0
  })

  it('接口根地址带上全局前缀，服务未运行时为空', () => {
    const store = useServerStore()
    expect(store.apiBaseUrl).toBe('')
    store.status = { state: 'running', baseUrl: 'http://127.0.0.1:5000', port: 5000, globalPrefix: 'api' }
    expect(store.baseUrl).toBe('http://127.0.0.1:5000')
    expect(store.globalPrefix).toBe('api')
    expect(store.apiBaseUrl).toBe('http://127.0.0.1:5000/api')
    store.status = { state: 'running', baseUrl: 'http://127.0.0.1:5000', port: 5000 }
    expect(store.apiBaseUrl).toBe('http://127.0.0.1:5000')
  })

  it('bind 先拉取一次状态再订阅变化', async () => {
    const store = useServerStore()
    await store.bind()
    expect(fakeServerApi.getStatus).toHaveBeenCalledTimes(1)
    expect(fakeServerApi.onStatus).toHaveBeenCalledTimes(1)
    expect(fakeServerApi.getStatus.mock.invocationCallOrder[0]).toBeLessThan(
      fakeServerApi.onStatus.mock.invocationCallOrder[0],
    )
    expect(store.status.state).toBe('stopped')
  })

  it('bind 只绑定一次，重复调用返回同一个取消函数', async () => {
    const store = useServerStore()
    const first = await store.bind()
    const second = await store.bind()
    expect(first).toBe(second)
    expect(fakeServerApi.getStatus).toHaveBeenCalledTimes(1)
    expect(fakeServerApi.onStatus).toHaveBeenCalledTimes(1)
  })

  it('订阅推送会更新状态与计算属性', async () => {
    const store = useServerStore()
    await store.bind()
    pushStatus({ state: 'running', baseUrl: 'http://127.0.0.1:52341', port: 52341 })
    expect(store.status.state).toBe('running')
    expect(store.isRunning).toBe(true)
    expect(store.stateText).toBe('运行中')
    expect(store.baseUrl).toBe('http://127.0.0.1:52341')
    pushStatus({ state: 'stopped' })
    expect(store.isRunning).toBe(false)
    expect(store.stateText).toBe('已停止')
  })

  it('取消绑定后不再接收状态推送', async () => {
    const store = useServerStore()
    const cancel = await store.bind()
    cancel()
    pushStatus({ state: 'running' })
    expect(store.status.state).toBe('stopped')
    expect(statusListeners).toHaveLength(0)
  })

  it('start 调用启动接口并更新状态', async () => {
    const store = useServerStore()
    await store.start()
    expect(fakeServerApi.start).toHaveBeenCalledTimes(1)
    expect(store.isRunning).toBe(true)
    expect(store.baseUrl).toBe('http://127.0.0.1:5000')
    expect(fakeServerApi.stop).not.toHaveBeenCalled()
  })

  it('stop 调用停止接口并更新状态', async () => {
    const store = useServerStore()
    await store.stop()
    expect(fakeServerApi.stop).toHaveBeenCalledTimes(1)
    expect(store.isRunning).toBe(false)
    expect(store.stateText).toBe('已停止')
  })
})
