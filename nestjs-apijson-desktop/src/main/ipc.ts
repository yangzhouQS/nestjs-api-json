import { dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { assertAdminMethod, type AdminMethod } from '@shared/admin-protocol'
import type { DesktopSettings, SettingsPatch } from '@shared/settings'
import type { AppInfo } from '@shared/desktop-api'
import type { ServerStatus } from '@shared/server-status'
import { runIpcHandler } from '@shared/ipc-envelope'
import { JWT_SECRET_KEY, MYSQL_PASSWORD_KEY } from './settings-store'

export interface IpcDependencies {
  getWindow: () => BrowserWindow | null
  getStatus: () => ServerStatus
  startServer: () => Promise<ServerStatus>
  stopServer: () => Promise<ServerStatus>
  restartServer: () => Promise<ServerStatus>
  callAdmin: <T>(method: AdminMethod, params?: unknown) => Promise<T>
  testConnection: (params: unknown) => Promise<unknown>
  getSettings: () => DesktopSettings
  saveSettings: (patch: SettingsPatch) => DesktopSettings
  setPassword: (key: string, value: string | null) => void
  hasSecret: (key: string) => boolean
  getLogsText: () => string
  clearLogs: () => void
  exportLogs: (text: string) => Promise<string | null>
  getAppInfo: () => AppInfo
  chooseSqliteFile: (defaultPath?: string) => Promise<string | null>
  openUserDataFolder: () => Promise<void>
}

const channel = (name: string): string => `apijson:${name}`
const ALLOWED_SECRET_KEYS = new Set<string>([JWT_SECRET_KEY, MYSQL_PASSWORD_KEY])

export function registerIpc(deps: IpcDependencies): void {
  const guard = (event: IpcMainInvokeEvent): void => {
    const window = deps.getWindow()
    if (!window || event.sender !== window.webContents) {
      throw new Error('消息来源不被允许')
    }
  }
  // 主进程抛出的异常跨进程传递时只保留 message，自定义的错误码会丢失；
  // 因此统一封装成结果对象返回，由预加载脚本还原成带错误码的 Error
  const handle = (name: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel(name), (event, ...args) =>
      runIpcHandler(() => {
        guard(event)
        return handler(event, ...args)
      }),
    )
  }

  handle('server:getStatus', () => deps.getStatus())
  handle('server:start', () => deps.startServer())
  handle('server:stop', () => deps.stopServer())
  handle('server:restart', () => deps.restartServer())
  handle('admin:call', (_event, method, params) => {
    const adminMethod = assertAdminMethod(method)
    if (adminMethod === 'db.testConnection') return deps.testConnection(params)
    return deps.callAdmin(adminMethod, params)
  })
  handle('settings:get', () => deps.getSettings())
  handle('settings:save', (_event, patch) => deps.saveSettings((patch as SettingsPatch) ?? {}))
  handle('secrets:setPassword', (_event, key, value) => {
    if (typeof key !== 'string' || !ALLOWED_SECRET_KEYS.has(key)) throw new Error('密钥名不被允许')
    if (value !== null && typeof value !== 'string') throw new Error('密码格式不合法')
    deps.setPassword(key, value as string | null)
    return null
  })
  handle('secrets:hasPassword', (_event, key) =>
    typeof key === 'string' && ALLOWED_SECRET_KEYS.has(key) && deps.hasSecret(key),
  )
  handle('logs:clear', () => {
    deps.clearLogs()
    return null
  })
  handle('logs:export', () => deps.exportLogs(deps.getLogsText()))
  handle('app:getInfo', () => deps.getAppInfo())
  handle('app:openExternal', (_event, url) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('链接不被允许')
    return shell.openExternal(url)
  })
  handle('app:chooseSqliteFile', (_event, defaultPath) =>
    deps.chooseSqliteFile(typeof defaultPath === 'string' ? defaultPath : undefined),
  )
  handle('app:openUserDataFolder', () => deps.openUserDataFolder())
}
