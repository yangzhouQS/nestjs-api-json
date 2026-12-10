export const SETTINGS_SCHEMA_VERSION = 1 as const

export type SqliteDataSource = { type: 'sqlite'; storage: 'default' | string }
export type MysqlDataSource = {
  type: 'mysql'
  host: string
  port: number
  user: string
  database: string
  ssl: boolean
}
export type DataSourceConfig = SqliteDataSource | MysqlDataSource

export type ServerLogLevel = 'debug' | 'log' | 'warn' | 'error'

export interface DesktopSettings {
  schemaVersion: typeof SETTINGS_SCHEMA_VERSION
  dataSource: DataSourceConfig
  server: {
    port: 0 | number
    globalPrefix: string
    autoStart: boolean
    logLevel: ServerLogLevel
  }
  appearance: {
    theme: 'system' | 'light' | 'dark'
  }
}

export type SettingsPatch = {
  dataSource?: DataSourceConfig
  server?: Partial<DesktopSettings['server']>
  appearance?: Partial<DesktopSettings['appearance']>
}

export function defaultSettings(): DesktopSettings {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    dataSource: { type: 'sqlite', storage: 'default' },
    server: { port: 0, globalPrefix: '', autoStart: true, logLevel: 'debug' },
    appearance: { theme: 'system' },
  }
}
