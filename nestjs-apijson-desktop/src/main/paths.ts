import { join } from 'node:path'

export const APP_SCHEME = 'app'
export const APP_HOST = 'apijson-desktop'
export const APP_USER_DATA_NAME = 'apijson-desktop'
export const APP_TITLE = 'APIJSON 桌面版'
export const DEV_RENDERER_ORIGIN = 'http://localhost:5173'

export const RENDERER_DIR = join(__dirname, '..', 'renderer')
export const PRELOAD_PATH = join(__dirname, '..', 'preload', 'index.js')
export const SERVER_ENTRY_PATH = join(__dirname, 'server-entry', 'index.js')

/** electron-vite 开发服务器地址：仅开发态存在，打包后为空 */
const currentDevRendererUrl = (): string | undefined => process.env.ELECTRON_RENDERER_URL || undefined

export function rendererUrl(devRendererUrl: string | undefined = currentDevRendererUrl()): string {
  return devRendererUrl || `${APP_SCHEME}://${APP_HOST}/index.html`
}

export function rendererOrigin(devRendererUrl: string | undefined = currentDevRendererUrl()): string {
  if (devRendererUrl) {
    try {
      return new URL(devRendererUrl).origin
    } catch {
      return DEV_RENDERER_ORIGIN
    }
  }
  return `${APP_SCHEME}://${APP_HOST}`
}

/**
 * 内嵌服务的 CORS 白名单。始终包含页面自身的来源；开发服务器来源只在开发态放行。
 * 打包版里它没有任何用途，却会让本机 5173 端口上的任意页面跨域读取内嵌服务
 */
export function corsOrigins(devRendererUrl: string | undefined = currentDevRendererUrl()): string[] {
  const origins = new Set<string>([rendererOrigin(devRendererUrl)])
  if (devRendererUrl) {
    origins.add(DEV_RENDERER_ORIGIN)
  }
  return [...origins]
}

export function resolveServerDir(isPackaged: boolean): string {
  const override = process.env.APIJSON_SERVER_DIR
  if (override) return override
  if (isPackaged) return join(process.resourcesPath, 'server')
  return join(__dirname, '..', '..', '..', 'nestjs-apijson-server')
}
