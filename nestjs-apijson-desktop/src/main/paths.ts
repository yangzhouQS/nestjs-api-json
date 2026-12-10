import { join } from 'node:path'

export const APP_SCHEME = 'app'
export const APP_HOST = 'apijson-desktop'
export const APP_USER_DATA_NAME = 'apijson-desktop'
export const APP_TITLE = 'APIJSON 桌面版'
export const DEV_RENDERER_ORIGIN = 'http://localhost:5173'

export const RENDERER_DIR = join(__dirname, '..', 'renderer')
export const PRELOAD_PATH = join(__dirname, '..', 'preload', 'index.js')
export const SERVER_ENTRY_PATH = join(__dirname, 'server-entry', 'index.js')

export function rendererUrl(): string {
  return process.env.ELECTRON_RENDERER_URL || `${APP_SCHEME}://${APP_HOST}/index.html`
}

export function rendererOrigin(): string {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    try {
      return new URL(devUrl).origin
    } catch {
      return DEV_RENDERER_ORIGIN
    }
  }
  return `${APP_SCHEME}://${APP_HOST}`
}

export function resolveServerDir(isPackaged: boolean): string {
  const override = process.env.APIJSON_SERVER_DIR
  if (override) return override
  if (isPackaged) return join(process.resourcesPath, 'server')
  return join(__dirname, '..', '..', '..', 'nestjs-apijson-server')
}
