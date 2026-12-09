/**
 * SQLite 适配器：基于 Node 内置 node:sqlite（DatabaseSync）
 * - 以 MySQL 兼容形态对外：SELECT -> { rows, rowCount }；写语句 -> { affectedRows, insertId }
 * - 注册 MySQL 方言函数：REGEXP / JSON_CONTAINS / JSON_CONTAINS_PATH，
 *   使 sql-builder 生成的官方 MySQL 风格 SQL 可直接在 SQLite 上执行
 */

import { DatabaseSync } from 'node:sqlite';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** 读类语句（返回行集），其余按写语句处理（返回影响信息） */
const READ_STATEMENT_RE = /^\s*(select|with|pragma|explain|values)\b/i;

export interface SqliteWriteResult {
  affectedRows: number;
  insertId: number;
  fieldCount: number;
  info: string;
}

export interface SqliteReadResult {
  rows: any[];
  rowCount: number;
}

export type SqliteResult = SqliteReadResult | SqliteWriteResult;

export function isSqliteWriteResult(result: any): result is SqliteWriteResult {
  return result !== null && typeof result === 'object' && 'affectedRows' in result && 'insertId' in result;
}

/** 解析 SQLite 存储路径：:memory: 原样返回；相对路径基于 cwd 解析并确保目录存在 */
export function resolveSqlitePath(rawPath: string): string {
  const target = (rawPath || ':memory:').trim();
  if (target === ':memory:' || target.startsWith('file:')) {
    return target;
  }
  const absolute = path.isAbsolute(target) ? target : path.resolve(process.cwd(), target);
  const dir = path.dirname(absolute);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return absolute;
}

/** 打开数据库并注册 MySQL 兼容函数 */
export function openSqliteDatabase(rawPath: string): DatabaseSync {
  const db = new DatabaseSync(resolveSqlitePath(rawPath));
  registerMysqlCompatFunctions(db);
  db.exec('PRAGMA foreign_keys = ON');
  if (rawPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
  }
  return db;
}

/** 注册 MySQL 方言 SQL 函数（SQLite 缺失的 REGEXP / JSON_CONTAINS / JSON_CONTAINS_PATH） */
export function registerMysqlCompatFunctions(db: DatabaseSync): void {
  db.function('regexp', (pattern: any, value: any) => {
    if (pattern === null || value === null) {
      return null;
    }
    try {
      return new RegExp(String(pattern)).test(String(value)) ? 1 : 0;
    } catch {
      return 0;
    }
  });

  db.function('json_length', (target: any) => {
    if (target === null) {
      return null;
    }
    try {
      const parsed = JSON.parse(String(target));
      if (Array.isArray(parsed)) {
        return parsed.length;
      }
      if (parsed !== null && typeof parsed === 'object') {
        return Object.keys(parsed).length;
      }
      return parsed === null ? null : 1;
    } catch {
      return null;
    }
  });

  db.function('left', (value: any, length: any) => String(value ?? '').slice(0, Number(length)));

  db.function('right', (value: any, length: any) => {
    const text = String(value ?? '');
    const n = Number(length);
    return n <= 0 ? '' : text.slice(Math.max(0, text.length - n));
  });

  db.function('json_contains', (target: any, candidate: any) => {
    if (target === null || candidate === null) {
      return null;
    }
    try {
      return jsonContains(JSON.parse(String(target)), JSON.parse(String(candidate))) ? 1 : 0;
    } catch {
      return 0;
    }
  });

  // MySQL 路径风格归一化：$.0 -> $[0]，供 JSON_CONTAINS_PATH 转译表达式使用
  db.function('mysql_json_path_exists', (target: any, rawPath: any) => {
    if (target === null) {
      return 0;
    }
    const path = String(rawPath ?? '');
    const normalized = path.startsWith('$')
      ? path.replace(/\.\d+(?=$|[.\[])/g, (m) => `[${m.slice(1)}]`) // $.0 -> $[0]
      : `$.${path}`;
    try {
      const row = db.prepare('SELECT json_type(?, ?) AS hit').get(String(target), normalized) as any;
      return row?.hit !== null && row?.hit !== undefined ? 1 : 0;
    } catch {
      return 0;
    }
  });
}

/** JSON_CONTAINS 语义：数组含元素 / 对象子集（对齐 MySQL） */
function jsonContains(target: any, candidate: any): boolean {
  if (Array.isArray(target)) {
    return target.some((item) => deepJsonEqual(item, candidate));
  }
  if (target !== null && typeof target === 'object' && candidate !== null && typeof candidate === 'object') {
    return Object.keys(candidate).every((key) => key in target && deepJsonEqual(target[key], candidate[key]));
  }
  return deepJsonEqual(target, candidate);
}

function deepJsonEqual(a: any, b: any): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * MySQL -> SQLite 方言转译（当前仅 JSON_CONTAINS_PATH）：
 * JSON_CONTAINS_PATH(col, 'one'|'all', path...) -> mysql_json_path_exists(col, ?) 的 OR/AND 组合
 * node:sqlite 自定义函数不支持变长参数，故在语句层转译（列引用不含括号，正则安全）
 */
export function translateMysqlSqlForSqlite(sql: string): string {
  return sql.replace(
    /JSON_CONTAINS_PATH\(\s*(`[^`]+`(?:\s*\.\s*`[^`]+`)?)\s*,\s*'(one|all)'\s*,\s*((?:\?\s*,\s*)*\?)\s*\)/gi,
    (_match, column: string, mode: string, placeholders: string) => {
      const count = (placeholders.match(/\?/g) ?? []).length;
      const checks = Array.from({ length: count }, () => `mysql_json_path_exists(${column}, ?)`);
      const joined = checks.join(mode.toLowerCase() === 'all' ? ' AND ' : ' OR ');
      return `(${joined})`;
    },
  );
}

/** 数组参数展开（对齐 mysql2 `?` 绑定数组语义）：id{}@ IN 引用数组等场景 */
export function expandArrayParams(sql: string, params: any[]): { sql: string; params: any[] } {
  if (!params.some((p) => Array.isArray(p))) {
    return { sql, params };
  }
  let index = 0;
  const expandedSql = sql.replace(/\?/g, () => {
    const param = params[index++];
    if (Array.isArray(param)) {
      if (param.length === 0) {
        return 'NULL'; // IN () 语义化为 IN (NULL)：恒不命中
      }
      // 扁平展开：IN (?) -> IN (?, ?, ?)，避免 SQLite 行值误用
      return param.map(() => '?').join(', ');
    }
    return '?';
  });
  return { sql: expandedSql, params: params.flat() };
}

/** 执行单条语句并归一化为 MySQL 兼容结果 */
export function executeSqliteStatement(db: DatabaseSync, sql: string, params: any[] = []): SqliteResult {
  const expanded = expandArrayParams(sql, params);
  const normalizedSql = translateMysqlSqlForSqlite(expanded.sql);
  const statement = db.prepare(normalizedSql);
  if (READ_STATEMENT_RE.test(normalizedSql)) {
    const rows = statement.all(...expanded.params) as any[];
    return { rows, rowCount: rows.length };
  }
  const info = statement.run(...expanded.params);
  const isInsert = /^\s*insert\b/i.test(normalizedSql);
  return {
    affectedRows: Number(info.changes),
    // MySQL 语义：仅 INSERT 返回自增 id，UPDATE/DELETE 的 insertId 恒 0
    insertId: isInsert && info.lastInsertRowid !== undefined ? Number(info.lastInsertRowid) : 0,
    fieldCount: 0,
    info: '',
  };
}

/** 同步事务：BEGIN -> fn -> COMMIT，异常 ROLLBACK 后抛出 */
export function runSqliteTransactionSync<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const outcome = fn();
    db.exec('COMMIT');
    return outcome;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // 回滚失败时保留原始异常
    }
    throw error;
  }
}

/** 每个数据库实例一个事务串行队列，避免并发 BEGIN 冲突 */
const transactionQueues = new WeakMap<DatabaseSync, Promise<unknown>>();

/** 异步事务：同一数据库上的事务串行执行，fn 内语句失败整体回滚 */
export async function runSqliteTransaction<T>(db: DatabaseSync, fn: () => Promise<T>): Promise<T> {
  const previous = transactionQueues.get(db) ?? Promise.resolve();
  const execution = previous.then(() => executeInTransaction(db, fn));
  transactionQueues.set(db, execution.catch(() => undefined));
  return execution;
}

async function executeInTransaction<T>(db: DatabaseSync, fn: () => Promise<T>): Promise<T> {
  db.exec('BEGIN');
  try {
    const outcome = await fn();
    db.exec('COMMIT');
    return outcome;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // 回滚失败时保留原始异常
    }
    throw error;
  }
}
