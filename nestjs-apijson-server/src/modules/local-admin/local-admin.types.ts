/**
 * 本地管理通道契约：方法名常量、错误码与全部参数/返回值类型
 * 桌面端按此契约编码，名称、参数、返回值、错误码必须严格一致
 */

import type { ConnectionTestConfig, ConnectionTestResult } from '@/modules/database/connection-checker';

export { ConnectionTestConfig, ConnectionTestResult };

/** 管理方法名（白名单） */
export const ADMIN_METHOD = {
  SERVER_INFO: 'server.info',
  SERVER_SHUTDOWN: 'server.shutdown',
  DB_TEST_CONNECTION: 'db.testConnection',
  ACCESS_LIST: 'access.list',
  ACCESS_SAVE: 'access.save',
  ACCESS_RESET_DEFAULTS: 'access.resetDefaults',
  TABLES_LIST: 'tables.list',
  TABLES_SCHEMA: 'tables.schema',
  DATA_PAGE: 'data.page',
  AUTH_ISSUE_TOKEN: 'auth.issueToken',
  CACHE_STATS: 'cache.stats',
  CACHE_FLUSH: 'cache.flush',
  SYSTEM_INIT_SCHEMA: 'system.initSchema',
} as const;

export type AdminMethodName = (typeof ADMIN_METHOD)[keyof typeof ADMIN_METHOD];

/** 管理通道错误码 */
export const ADMIN_ERROR_CODE = {
  INVALID_PARAMS: 'INVALID_PARAMS',
  UNKNOWN_METHOD: 'UNKNOWN_METHOD',
  ACCESS_TABLE_MISSING: 'ACCESS_TABLE_MISSING',
} as const;

/** access 表不存在时的固定文案（桌面端据此显示"初始化权限表"按钮） */
export const ACCESS_TABLE_MISSING_MESSAGE = '权限表不存在，请先初始化系统表';

/** 管理通道错误：带 code 与 message，reject 给调用方 */
export class LocalAdminError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'LocalAdminError';
    this.code = code;
  }
}

/** 权限行：7 个角色列 + 假删配置 */
export interface AccessRow {
  id?: number;
  name: string;
  alias?: string;
  get: string[];
  head: string[];
  gets: string[];
  heads: string[];
  post: string[];
  put: string[];
  delete: string[];
  fakeDelete?: { deletedKey: string; deletedValue: number } | null;
}

/** server.info 返回 */
export interface ServerInfoResult {
  baseUrl: string;
  port: number;
  dbType: string;
  dbName: string;
  dbVersion: string;
  startedAt: number;
}

/** server.shutdown 返回 */
export interface ShutdownResult {
  ok: true;
}

/** access.list 返回 */
export interface AccessListResult {
  rows: AccessRow[];
  unconfiguredTables: string[];
}

/** access.save 入参 */
export interface AccessSaveParams {
  upsert: AccessRow[];
  remove: string[];
}

/** access.save 返回 */
export interface AccessSaveResult {
  ok: true;
  appliedAt: number;
}

/** access.resetDefaults 返回 */
export interface ResetDefaultsResult {
  ok: true;
}

/** tables.list 返回 */
export interface TablesListResult {
  tables: Array<{ name: string; rowCount: number | null }>;
}

/** tables.schema 入参 */
export interface TableSchemaParams {
  table: string;
}

/** 列描述 */
export interface ColumnInfo {
  name: string;
  type: string;
  primaryKey: boolean;
  autoIncrement: boolean;
  nullable: boolean;
}

/** 索引描述 */
export interface IndexInfo {
  name: string;
  columns: string[];
  unique: boolean;
}

/** tables.schema 返回 */
export interface TableSchemaResult {
  columns: ColumnInfo[];
  indexes: IndexInfo[];
}

/** data.page 入参 */
export interface DataPageParams {
  table: string;
  page: number;
  pageSize: number;
}

/** data.page 返回 */
export interface DataPageResult {
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
}

/** auth.issueToken 入参 */
export interface IssueTokenParams {
  role: string;
  id?: number;
}

/** auth.issueToken 返回 */
export interface IssueTokenResult {
  token: string;
  expiresAt: number;
}

/** cache.stats 返回 */
export interface CacheStatsResult {
  entries: number;
  hits: number;
  misses: number;
}

/** cache.flush 返回 */
export interface CacheFlushResult {
  removed: number;
}

/** system.initSchema 返回 */
export interface InitSchemaResult {
  created: string[];
  seeded: string[];
}

/** createServer 注入 server.info 所需的启动信息 */
export interface ServerInfoInjection {
  baseUrl: string;
  port: number;
  startedAt: number;
}
