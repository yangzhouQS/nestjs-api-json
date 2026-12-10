import type { ConnectionConfig, ServerLogEntry } from './server-contract'
import type { IpcEnvelope } from './ipc-envelope'
import type { AdminMethod, AdminMethodParams, AdminMethodResults } from './admin-protocol'
import type { DesktopSettings, SettingsPatch } from './settings'
import type { ServerStatus } from './server-status'

export type ConnectionTestRequest = ConnectionConfig & { useSavedPassword?: boolean }

export type DesktopAdminParams = Omit<AdminMethodParams, 'db.testConnection'> & {
  'db.testConnection': ConnectionTestRequest
}

export interface AppInfo {
  platform: string
  version: string
  userDataDir: string
}

/**
 * 页面直接使用的接口形态：成功返回值，失败抛出带 code 的 Error。
 *
 * 预加载脚本暴露的是由它推导出的原始形态 RawDesktopApi（见文件末尾）：永远成功返回结果封装对象。
 * 原因：Error 对象跨进程、跨上下文隔离桥时只保留 message，自定义的 code 会丢失。
 */
export interface ApijsonDesktopApi {
  server: {
    getStatus(): Promise<ServerStatus>
    start(): Promise<ServerStatus>
    stop(): Promise<ServerStatus>
    restart(): Promise<ServerStatus>
    onStatus(callback: (status: ServerStatus) => void): () => void
  }
  logs: {
    onEntry(callback: (entry: ServerLogEntry) => void): () => void
    clear(): Promise<void>
    export(): Promise<string | null>
  }
  admin: {
    call<M extends AdminMethod>(method: M, params?: DesktopAdminParams[M]): Promise<AdminMethodResults[M]>
  }
  settings: {
    get(): Promise<DesktopSettings>
    save(patch: SettingsPatch): Promise<DesktopSettings>
  }
  secrets: {
    setPassword(key: string, value: string | null): Promise<void>
    hasPassword(key: string): Promise<boolean>
  }
  app: {
    getInfo(): Promise<AppInfo>
    openExternal(url: string): Promise<void>
    chooseSqliteFile(defaultPath?: string): Promise<string | null>
    openUserDataFolder(): Promise<void>
  }
}

type WrapPromise<T> = T extends Promise<infer Value> ? Promise<IpcEnvelope<Value>> : T
type Rawify<T> = {
  [K in keyof T]: T[K] extends (...args: never[]) => unknown
    ? (...args: Parameters<T[K]>) => WrapPromise<ReturnType<T[K]>>
    : T[K] extends object
      ? Rawify<T[K]>
      : T[K]
}

export type RawDesktopApi = Omit<Rawify<ApijsonDesktopApi>, 'admin'> & {
  admin: {
    call<M extends AdminMethod>(method: M, params?: DesktopAdminParams[M]): Promise<IpcEnvelope<AdminMethodResults[M]>>
  }
}
