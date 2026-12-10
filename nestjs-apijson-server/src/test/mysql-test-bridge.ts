/**
 * MySQL 镜像测试桥：把内存 SQLite 的演示库（默认测试套件使用的那一份）原样搬到 MySQL，
 * 让同一批接口用例可以在 MySQL 上重复运行，用于发现方言差异。
 * 只在提供了 APIJSON_TEST_MYSQL_PORT 时启用；每个测试应用使用一个独立的随机命名库，关闭时删除。
 */

import * as mysql from 'mysql2/promise';
import type { DatabaseSync } from 'node:sqlite';
import { openSqliteDatabase } from '@/modules/database/sqlite-adapter';
import { BUSINESS_TABLES, seedSqliteDatabase } from '@/modules/database/sqlite-seeder';

const host = process.env.APIJSON_TEST_MYSQL_HOST || '127.0.0.1';
const port = Number(process.env.APIJSON_TEST_MYSQL_PORT || 0);
const user = process.env.APIJSON_TEST_MYSQL_USER || 'root';
const password = process.env.APIJSON_TEST_MYSQL_PASSWORD || '';

export const isMysqlTestMode = port > 0;

const quoteIdent = (name: string): string => `\`${name.replace(/`/g, '``')}\``;

let admin: mysql.Connection | null = null;
let sequence = 0;
const liveDatabases = new Set<string>();

async function adminConnection(): Promise<mysql.Connection> {
  if (!admin) {
    admin = await mysql.createConnection({ host, port, user, password, charset: 'utf8mb4' });
  }
  return admin;
}

export function createGoldenSource(): DatabaseSync {
  const source = openSqliteDatabase(':memory:');
  seedSqliteDatabase(source, 'always');
  return source;
}

interface TableColumnInfo {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

interface TablePlan {
  table: string;
  columns: string[];
  ddl: string;
  /** 自增主键列：SQLite 的单列 INTEGER PRIMARY KEY 是 rowid 别名，无论是否写 AUTOINCREMENT 都会自增 */
  autoIncrementColumn?: string;
}

function mysqlColumnType(column: TableColumnInfo, maxLength: number): string {
  const upper = column.type.toUpperCase();
  if (upper.includes('INT')) {
    return 'INT';
  }
  if (/REAL|FLOA|DOUB|NUMERIC|DECIMAL/.test(upper)) {
    return 'DOUBLE';
  }
  if (upper.includes('BLOB')) {
    return 'LONGBLOB';
  }
  // 有默认值或内容较短的文本用 VARCHAR（MySQL 8.0.12 的 TEXT 不能带字面量默认值），其余用 TEXT
  if (column.dflt_value !== null || maxLength <= 255) {
    return `VARCHAR(${Math.max(255, maxLength + 64)})`;
  }
  return 'TEXT';
}

function planTable(source: DatabaseSync, table: string): TablePlan {
  const info = source.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as unknown as TableColumnInfo[];
  const rows = source.prepare(`SELECT * FROM ${quoteIdent(table)}`).all() as Record<string, unknown>[];
  const primaryKey = info.filter((column) => column.pk > 0);
  const autoIncrementColumn =
    primaryKey.length === 1 && primaryKey[0].type.toUpperCase().includes('INT') ? primaryKey[0].name : undefined;
  const columnDdl = info.map((column) => {
    const maxLength = rows.reduce((max, row) => Math.max(max, String(row[column.name] ?? '').length), 0);
    const isPrimaryKey = column.pk > 0;
    const type = mysqlColumnType(column, maxLength);
    let ddl = `${quoteIdent(column.name)} ${type}`;
    if (autoIncrementColumn === column.name) {
      return `${ddl} NOT NULL AUTO_INCREMENT`;
    }
    ddl += column.notnull || isPrimaryKey ? ' NOT NULL' : ' NULL';
    if (!isPrimaryKey && column.dflt_value !== null && column.dflt_value.toUpperCase() !== 'NULL' && !type.startsWith('TEXT')) {
      ddl += ` DEFAULT ${column.dflt_value}`;
    }
    return ddl;
  });
  const primaryClause =
    primaryKey.length > 0 ? `, PRIMARY KEY (${primaryKey.map((column) => quoteIdent(column.name)).join(', ')})` : '';
  return {
    table,
    columns: info.map((column) => column.name),
    ddl: `CREATE TABLE __DB__.${quoteIdent(table)} (${columnDdl.join(', ')}${primaryClause}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
    autoIncrementColumn,
  };
}

function listTables(source: DatabaseSync): string[] {
  const rows = source
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

const normalizeValue = (value: unknown): unknown => (value instanceof Uint8Array ? Buffer.from(value) : value);

async function insertRows(connection: mysql.Connection, source: DatabaseSync, plan: TablePlan, database: string): Promise<void> {
  const rows = source.prepare(`SELECT * FROM ${quoteIdent(plan.table)}`).all() as Record<string, unknown>[];
  if (rows.length === 0) {
    return;
  }
  const values = rows.map((row) => plan.columns.map((column) => normalizeValue(row[column])));
  await connection.query(
    `INSERT INTO ${quoteIdent(database)}.${quoteIdent(plan.table)} (${plan.columns.map(quoteIdent).join(', ')}) VALUES ?`,
    [values],
  );
}

async function importTables(
  connection: mysql.Connection,
  source: DatabaseSync,
  database: string,
  tables: string[],
  truncate: boolean,
): Promise<void> {
  for (const table of tables) {
    const plan = planTable(source, table);
    const qualified = `${quoteIdent(database)}.${quoteIdent(plan.table)}`;
    if (truncate) {
      await connection.query(`DELETE FROM ${qualified}`);
    } else {
      await connection.query(plan.ddl.replace('__DB__', quoteIdent(database)));
    }
    await insertRows(connection, source, plan, database);
    if (plan.autoIncrementColumn) {
      // 对齐 SQLite 的自增语义：计数器回到“当前最大 id + 1”，而不是停留在历史最大值
      const nextRow = source
        .prepare(`SELECT COALESCE(MAX(${quoteIdent(plan.autoIncrementColumn)}), 0) + 1 AS nextId FROM ${quoteIdent(plan.table)}`)
        .get() as { nextId: number };
      await connection.query(`ALTER TABLE ${qualified} AUTO_INCREMENT = ${Number(nextRow.nextId)}`);
    }
  }
}

export async function createMysqlMirrorDatabase(source: DatabaseSync): Promise<string> {
  const connection = await adminConnection();
  sequence += 1;
  const database = `apijson_it_${process.pid}_${Date.now().toString(36)}_${sequence}`;
  await connection.query(`CREATE DATABASE ${quoteIdent(database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`);
  liveDatabases.add(database);
  await importTables(connection, source, database, listTables(source), false);
  return database;
}

export async function resetMysqlMirrorDatabase(database: string): Promise<void> {
  const connection = await adminConnection();
  await importTables(connection, createGoldenSource(), database, [...BUSINESS_TABLES], true);
}

export async function dropMysqlMirrorDatabase(database: string): Promise<void> {
  if (!admin) {
    return;
  }
  await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(database)}`);
  liveDatabases.delete(database);
  if (liveDatabases.size === 0) {
    await admin.end();
    admin = null;
  }
}

export const mysqlTestConnectionInfo = { host, port, user, password };
