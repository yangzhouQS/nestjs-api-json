import type { ConnectionConfig } from './server-contract'

export const ADMIN_METHODS = [
  'server.info',
  'server.shutdown',
  'db.testConnection',
  'access.list',
  'access.save',
  'access.resetDefaults',
  'tables.list',
  'tables.schema',
  'data.page',
  'auth.issueToken',
  'cache.stats',
  'cache.flush',
  'system.initSchema',
] as const

export type AdminMethod = (typeof ADMIN_METHODS)[number]

export interface AccessRow {
  id?: number
  name: string
  alias?: string
  get: string[]
  head: string[]
  gets: string[]
  heads: string[]
  post: string[]
  put: string[]
  delete: string[]
  fakeDelete?: { deletedKey: string; deletedValue: number } | null
}

export interface ServerInfo {
  baseUrl: string
  port: number
  dbType: string
  dbName: string
  dbVersion: string
  startedAt: number
}

export interface TableColumn {
  name: string
  type: string
  primaryKey: boolean
  autoIncrement: boolean
  nullable: boolean
}

export interface TableIndex {
  name: string
  columns: string[]
  unique: boolean
}

export interface TableSchema {
  columns: TableColumn[]
  indexes: TableIndex[]
}

export interface AccessListResult {
  rows: AccessRow[]
  unconfiguredTables: string[]
}

export interface AccessSaveParams {
  upsert: AccessRow[]
  remove: string[]
}

export interface DataPageParams {
  table: string
  page: number
  pageSize: number
}

export interface DataPageResult {
  rows: Record<string, unknown>[]
  total: number
  page: number
  pageSize: number
}

export interface IssueTokenParams {
  role: string
  id?: number
}

export interface IssuedToken {
  token: string
  expiresAt: number
}

export interface AdminMethodParams {
  'server.info': void
  'server.shutdown': void
  'db.testConnection': ConnectionConfig
  'access.list': void
  'access.save': AccessSaveParams
  'access.resetDefaults': void
  'tables.list': void
  'tables.schema': { table: string }
  'data.page': DataPageParams
  'auth.issueToken': IssueTokenParams
  'cache.stats': void
  'cache.flush': void
  'system.initSchema': void
}

export interface AdminMethodResults {
  'server.info': ServerInfo
  'server.shutdown': { ok: true }
  'db.testConnection': import('./server-contract').ConnectionTestResult
  'access.list': AccessListResult
  'access.save': { ok: true; appliedAt: number }
  'access.resetDefaults': { ok: true }
  'tables.list': { tables: { name: string; rowCount: number | null }[] }
  'tables.schema': TableSchema
  'data.page': DataPageResult
  'auth.issueToken': IssuedToken
  'cache.stats': { entries: number; hits: number; misses: number }
  'cache.flush': { removed: number }
  'system.initSchema': { created: string[]; seeded: string[] }
}

export const ACCESS_TABLE_MISSING = 'ACCESS_TABLE_MISSING'

export function isAdminMethod(method: unknown): method is AdminMethod {
  return typeof method === 'string' && (ADMIN_METHODS as readonly string[]).includes(method)
}

export function assertAdminMethod(method: unknown): AdminMethod {
  if (!isAdminMethod(method)) {
    throw Object.assign(new Error(`未知的管理方法: ${String(method)}`), { code: 'UNKNOWN_METHOD' })
  }
  return method
}
