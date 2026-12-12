import { describe, expect, it } from 'vitest'
import { APP_HOST, APP_SCHEME, DEV_RENDERER_ORIGIN, corsOrigins, rendererOrigin, rendererUrl } from './paths'

describe('paths', () => {
  it('开发态的 CORS 白名单包含页面来源与开发服务器来源', () => {
    expect(corsOrigins('http://127.0.0.1:5173').sort()).toEqual(
      ['http://127.0.0.1:5173', DEV_RENDERER_ORIGIN].sort(),
    )
    expect(corsOrigins(DEV_RENDERER_ORIGIN)).toEqual([DEV_RENDERER_ORIGIN])
  })

  it('打包版只放行应用自身的协议来源，不含开发服务器来源', () => {
    expect(corsOrigins(undefined)).toEqual([`${APP_SCHEME}://${APP_HOST}`])
  })

  it('页面地址与页面来源：开发态用开发服务器，否则用应用协议', () => {
    expect(rendererUrl('http://localhost:5173')).toBe('http://localhost:5173')
    expect(rendererUrl(undefined)).toBe(`${APP_SCHEME}://${APP_HOST}/index.html`)
    expect(rendererOrigin(undefined)).toBe(`${APP_SCHEME}://${APP_HOST}`)
  })

  it('开发服务器地址不合法时回落到默认开发来源', () => {
    expect(rendererOrigin('not a url')).toBe(DEV_RENDERER_ORIGIN)
  })
})
