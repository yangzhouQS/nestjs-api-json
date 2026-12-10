import { isIpcEnvelope, unwrapIpcEnvelope } from '@shared/ipc-envelope'
import type { ApijsonDesktopApi, RawDesktopApi } from '@shared/desktop-api'

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === 'object' && value !== null && typeof (value as PromiseLike<unknown>).then === 'function'

const wrapValue = (value: unknown): unknown => {
  if (typeof value === 'function') {
    return (...args: unknown[]) => wrapValue(value(...args))
  }
  if (isPromiseLike(value)) {
    return value.then((result: unknown) => (isIpcEnvelope(result) ? unwrapIpcEnvelope(result) : result))
  }
  if (value && typeof value === 'object') {
    return wrapObject(value as Record<string, unknown>)
  }
  return value
}

const wrapObject = (source: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(source).map(([key, value]) => [key, wrapValue(value)]))

/**
 * 把预加载脚本暴露的原始接口（永远返回结果封装对象）包装成页面使用的形态：
 * 成功返回值，失败在页面自己的执行环境里抛出带 code 的 Error。
 */
export function wrapRawApi(raw: RawDesktopApi): ApijsonDesktopApi {
  return wrapObject(raw as unknown as Record<string, unknown>) as unknown as ApijsonDesktopApi
}

export function installDesktopApi(target: Window): ApijsonDesktopApi {
  if (!target.apijsonRaw) {
    throw new Error('预加载脚本未就绪：缺少 window.apijsonRaw')
  }
  const api = wrapRawApi(target.apijsonRaw)
  Object.defineProperty(target, 'apijson', { value: api, writable: false, configurable: false })
  return api
}
