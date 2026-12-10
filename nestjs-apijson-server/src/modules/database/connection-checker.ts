/**
 * 独立连接测试：不依赖 Nest 容器，按传入配置探测 SQLite 文件或 MySQL 服务器
 * - SQLite：文件存在时只读打开执行 SELECT 1；不存在时校验父目录存在且可写（willCreate）
 * - MySQL：临时连接（connectTimeout 5000ms）执行 SELECT VERSION() 后立即关闭
 * - 任何失败都返回 { ok: false, message }，绝不抛异常、不留未关闭连接
 */

import { DatabaseSync } from 'node:sqlite';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as mysql from 'mysql2/promise';

/** 连接测试入参：SQLite 传 storage；MySQL 传主机等连接信息 */
export interface ConnectionTestConfig {
  type: 'sqlite' | 'mysql';
  storage?: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  ssl?: boolean;
}

/** 连接测试出参：失败时只有 message；成功时带版本号；库文件将新建时带 willCreate */
export interface ConnectionTestResult {
  ok: boolean;
  version?: string;
  message?: string;
  willCreate?: boolean;
}

/** SQLite 版本探测（与目标文件无关，取本地 SQLite 库版本号） */
function probeSqliteVersion(): string {
  const db = new DatabaseSync(':memory:');
  try {
    const row = db.prepare('SELECT sqlite_version() AS version').get() as any;
    return `SQLite ${row?.version ?? 'unknown'}`;
  } finally {
    db.close();
  }
}

/** SQLite 连接测试：文件存在只读校验；不存在校验父目录可写并标记 willCreate */
function testSqliteConnection(storage: unknown): ConnectionTestResult {
  if (typeof storage !== 'string' || storage.trim() === '') {
    return { ok: false, message: 'SQLite 配置缺少 storage 路径' };
  }
  const target = storage.trim();
  if (target === ':memory:' || target.startsWith('file:')) {
    try {
      const version = probeSqliteVersion();
      return { ok: true, version };
    } catch (error) {
      return { ok: false, message: `SQLite 打开失败: ${(error as Error).message}` };
    }
  }

  if (fs.existsSync(target)) {
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(target, { readOnly: true });
      db.prepare('SELECT 1 AS ok').get();
      const row = db.prepare('SELECT sqlite_version() AS version').get() as any;
      return { ok: true, version: `SQLite ${row?.version ?? 'unknown'}` };
    } catch (error) {
      return { ok: false, message: `SQLite 文件无法读取: ${(error as Error).message}` };
    } finally {
      db?.close();
    }
  }

  const dir = path.dirname(path.resolve(target));
  try {
    const stat = fs.statSync(dir);
    if (!stat.isDirectory()) {
      return { ok: false, message: `父目录不是目录: ${dir}` };
    }
    fs.accessSync(dir, fs.constants.W_OK);
  } catch {
    return { ok: false, message: `父目录不存在或不可写: ${dir}` };
  }
  return { ok: true, version: probeSqliteVersion(), willCreate: true };
}

/** MySQL 连接测试：临时连接执行 SELECT VERSION()，失败返回错误码与原因 */
async function testMysqlConnection(config: Record<string, unknown>): Promise<ConnectionTestResult> {
  let connection: mysql.Connection | null = null;
  try {
    connection = await mysql.createConnection({
      host: String(config.host ?? 'localhost'),
      port: Number(config.port) || 3306,
      user: String(config.user ?? ''),
      password: config.password === undefined || config.password === null ? '' : String(config.password),
      database: config.database === undefined || config.database === null ? undefined : String(config.database),
      ssl: config.ssl === true ? { rejectUnauthorized: false } : undefined,
      connectTimeout: 5000,
    });
    const [rows] = await connection.query<mysql.RowDataPacket[]>('SELECT VERSION() AS version');
    return { ok: true, version: String((rows as any[])[0]?.version ?? 'unknown') };
  } catch (error) {
    const err = error as { code?: string; message?: string };
    const message = err.code ? `${err.code}: ${err.message ?? ''}`.trim() : String(err.message ?? error);
    return { ok: false, message };
  } finally {
    if (connection) {
      try {
        await connection.end();
      } catch {
        connection.destroy();
      }
    }
  }
}

/** 按传入配置测试数据库连接（config 形态见 ConnectionTestConfig），永不抛异常 */
export async function testConnectionWith(config: unknown): Promise<ConnectionTestResult> {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return { ok: false, message: '连接配置必须是对象' };
  }
  const cfg = config as Record<string, unknown>;
  if (cfg.type === 'sqlite') {
    return testSqliteConnection(cfg.storage);
  }
  if (cfg.type === 'mysql') {
    if (typeof cfg.host !== 'string' || cfg.host === '') {
      return { ok: false, message: 'MySQL 配置缺少 host' };
    }
    if (typeof cfg.database !== 'string' || cfg.database === '') {
      return { ok: false, message: 'MySQL 配置缺少 database' };
    }
    return testMysqlConnection(cfg);
  }
  return { ok: false, message: `不支持的数据库类型: ${String(cfg.type)}` };
}
