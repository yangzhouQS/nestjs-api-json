import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { RawDesktopApi } from '@shared/desktop-api'
import type { ServerLogEntry } from '@shared/server-contract'
import type { ServerStatus } from '@shared/server-status'
import type { IpcEnvelope } from '@shared/ipc-envelope'
import { isIpcEnvelope } from '@shared/ipc-envelope'

// 这里只能返回“结果封装对象”，不能抛出带自定义属性的 Error：
// 无论跨进程还是跨上下文隔离桥，Error 都只保留 message，错误码会丢失。失败统一还原成 Error 的动作放在页面一侧。
const invoke = <T>(name: string, ...args: unknown[]): Promise<IpcEnvelope<T>> =>
  ipcRenderer.invoke(`apijson:${name}`, ...args).then((result: unknown) =>
    isIpcEnvelope(result) ? (result as IpcEnvelope<T>) : { ok: true, value: result as T },
  )

const subscribe = <T>(name: string, callback: (payload: T) => void): (() => void) => {
  const handler = (_event: IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(`apijson:${name}`, handler)
  return () => {
    ipcRenderer.removeListener(`apijson:${name}`, handler)
  }
}

const rawApi: RawDesktopApi = {
  server: {
    getStatus: () => invoke('server:getStatus'),
    start: () => invoke('server:start'),
    stop: () => invoke('server:stop'),
    restart: () => invoke('server:restart'),
    onStatus: (callback) => subscribe<ServerStatus>('server:status', callback),
  },
  logs: {
    onEntry: (callback) => subscribe<ServerLogEntry>('logs:entry', callback),
    clear: () => invoke('logs:clear'),
    export: () => invoke('logs:export'),
  },
  admin: {
    call: (method, params) => invoke('admin:call', method, params),
  },
  settings: {
    get: () => invoke('settings:get'),
    save: (patch) => invoke('settings:save', patch),
  },
  secrets: {
    setPassword: (key, value) => invoke('secrets:setPassword', key, value),
    hasPassword: (key) => invoke('secrets:hasPassword', key),
  },
  app: {
    getInfo: () => invoke('app:getInfo'),
    openExternal: (url) => invoke('app:openExternal', url),
    chooseSqliteFile: (defaultPath) => invoke('app:chooseSqliteFile', defaultPath),
    openUserDataFolder: () => invoke('app:openUserDataFolder'),
  },
}

contextBridge.exposeInMainWorld('apijsonRaw', rawApi)
