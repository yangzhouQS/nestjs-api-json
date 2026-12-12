import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ConnectionConfig } from '@shared/server-contract'
import type { DataSourceConfig, DesktopSettings } from '@shared/settings'

export const DEFAULT_SQLITE_FILE = 'apijson.db'
export const DEFAULT_MYSQL_PORT = 3306

export function resolveSqliteStorage(settings: DesktopSettings, userDataDir: string): string {
  const source = settings.dataSource
  if (source.type === 'sqlite' && source.storage !== 'default') return source.storage
  return join(userDataDir, 'data', DEFAULT_SQLITE_FILE)
}

export function prepareDataSource(settings: DesktopSettings, userDataDir: string): void {
  if (settings.dataSource.type !== 'sqlite') return
  const storage = resolveSqliteStorage(settings, userDataDir)
  if (storage !== ':memory:') {
    mkdirSync(dirname(storage), { recursive: true })
  }
}

export function buildConnectionConfig(
  settings: DesktopSettings,
  userDataDir: string,
  mysqlPassword: string | null,
): ConnectionConfig {
  const source: DataSourceConfig = settings.dataSource
  if (source.type === 'sqlite') {
    return { type: 'sqlite', storage: resolveSqliteStorage(settings, userDataDir) }
  }
  const config: Exclude<ConnectionConfig, { type: 'sqlite' }> = {
    type: 'mysql',
    host: source.host,
    port: source.port,
    user: source.user,
    database: source.database,
    ssl: source.ssl,
  }
  if (mysqlPassword) config.password = mysqlPassword
  return config
}

/**
 * fork 服务进程时就注入的环境变量。服务端模块被加载的那一刻就会读取其中一部分（如 IGNORE_ENV_FILE），
 * 而连接测试会先于 start 触发模块加载，所以不能等到 start 才注入；start 时的环境变量取值与此保持一致
 */
export const FORK_TIME_ENV: Readonly<Record<string, string>> = {
  IGNORE_ENV_FILE: 'true',
  LOCAL_ADMIN: '1',
  CACHE_TYPE: 'memory',
}

export function buildServerEnv(
  settings: DesktopSettings,
  userDataDir: string,
  jwtSecret: string,
  mysqlPassword: string | null,
): Record<string, string> {
  const env: Record<string, string> = {
    DB_TYPE: settings.dataSource.type,
    DB_SQLITE_SEED: 'auto',
    JWT_SECRET: jwtSecret,
    ...FORK_TIME_ENV,
  }
  const source = settings.dataSource
  if (source.type === 'sqlite') {
    env.DB_STORAGE = resolveSqliteStorage(settings, userDataDir)
  } else {
    env.DB_HOST = source.host
    env.DB_PORT = String(source.port || DEFAULT_MYSQL_PORT)
    env.DB_USERNAME = source.user
    env.DB_PASSWORD = mysqlPassword ?? ''
    env.DB_DATABASE = source.database
    env.DB_SSL = source.ssl ? 'true' : 'false'
  }
  return env
}

export function describeDataSource(settings: DesktopSettings): string {
  const source = settings.dataSource
  if (source.type === 'sqlite') {
    return source.storage === 'default' ? 'SQLite：默认演示库' : `SQLite：${source.storage}`
  }
  return `MySQL：${source.host}:${source.port}/${source.database}`
}
