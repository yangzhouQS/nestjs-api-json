import { describe, expect, it } from 'vitest'
import type { RawDesktopApi } from '@shared/desktop-api'
import type { ServerStatus } from '@shared/server-status'
import { installDesktopApi, wrapRawApi } from './desktop-bridge'

const success = <T>(value: T) => Promise.resolve({ ok: true as const, value })
const failure = (code: string, message: string) =>
  Promise.resolve({ ok: false as const, error: { code, message } })

const createRawApi = (): RawDesktopApi => {
  let status: ServerStatus = { state: 'running', baseUrl: 'http://127.0.0.1:5000' }
  const listeners = new Set<(status: ServerStatus) => void>()
  return {
    server: {
      getStatus: () => success({ ...status }),
      start: () => success({ ...status }),
      stop: () => success({ ...status }),
      restart: () => failure('SERVER_NOT_RUNNING', '服务未运行'),
      onStatus: (callback) => {
        listeners.add(callback)
        return () => {
          listeners.delete(callback)
        }
      },
    },
    logs: {
      onEntry: () => () => undefined,
      clear: () => success(undefined),
      export: () => success(null),
    },
    admin: {
      call: ((method: string) =>
        method === 'access.list'
          ? failure('ACCESS_TABLE_MISSING', '权限表不存在，请先初始化系统表')
          : success({ ok: true })) as RawDesktopApi['admin']['call'],
    },
    settings: {
      get: () => success({} as never),
      save: () => success({} as never),
    },
    secrets: {
      setPassword: () => success(undefined as void),
      hasPassword: () => success(false),
    },
    app: {
      getInfo: () => success({ platform: 'win32', version: '0.1.0', userDataDir: 'D:/data' }),
      openExternal: () => success(undefined as void),
      chooseSqliteFile: () => success(null),
      openUserDataFolder: () => success(undefined as void),
    },
  }
}

describe('页面侧接口包装', () => {
  it('成功时返回封装里的值，嵌套命名空间逐层包装', async () => {
    const api = wrapRawApi(createRawApi())
    await expect(api.server.getStatus()).resolves.toMatchObject({ state: 'running' })
    await expect(api.app.getInfo()).resolves.toEqual({ platform: 'win32', version: '0.1.0', userDataDir: 'D:/data' })
    await expect(api.logs.export()).resolves.toBeNull()
    await expect(api.secrets.hasPassword('mysql-password')).resolves.toBe(false)
  })

  it('失败时在页面环境里抛出带错误码的 Error', async () => {
    const api = wrapRawApi(createRawApi())
    await expect(api.server.restart()).rejects.toMatchObject({ code: 'SERVER_NOT_RUNNING', message: '服务未运行' })
    await expect(api.admin.call('access.list')).rejects.toMatchObject({
      code: 'ACCESS_TABLE_MISSING',
      message: '权限表不存在，请先初始化系统表',
    })
    await expect(api.admin.call('cache.stats')).resolves.toEqual({ ok: true })
    const caught = await api.admin.call('access.list').catch((error: unknown) => error)
    expect(caught).toBeInstanceOf(Error)
  })

  it('订阅函数照常工作，退订后不再收到', () => {
    const api = wrapRawApi(createRawApi())
    const seen: ServerStatus[] = []
    const unsubscribe = api.server.onStatus((status) => seen.push(status))
    return api.server.getStatus().then(() => {
      expect(seen).toHaveLength(0)
      expect(typeof unsubscribe).toBe('function')
      expect(unsubscribe()).toBeUndefined()
    })
  })

  it('installDesktopApi 把包装后的接口挂到 window.apijson 且不可改写', () => {
    const target = { apijsonRaw: createRawApi() } as unknown as Window
    const installed = installDesktopApi(target)
    expect(target.apijson).toBe(installed)
    expect(Object.getOwnPropertyDescriptor(target, 'apijson')).toMatchObject({ writable: false, configurable: false })
  })

  it('缺少预加载接口时给出明确错误', () => {
    expect(() => installDesktopApi({} as unknown as Window)).toThrow('缺少 window.apijsonRaw')
  })
})
