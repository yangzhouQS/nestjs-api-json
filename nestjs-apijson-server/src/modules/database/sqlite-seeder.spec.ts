/**
 * 种子器模式测试：always 重灌 / auto 保留已有权限 / never 只建表 / seed=false 不建表
 */

import { describe, it, expect, afterAll } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from './database.service';
import { seedSqliteDatabase } from './sqlite-seeder';

function newDb(): DatabaseSync {
  return new DatabaseSync(':memory:');
}

function count(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM \`${table}\``).get() as any;
  return Number(row?.cnt ?? 0);
}

function userGetRoles(db: DatabaseSync): string {
  const row = db.prepare('SELECT `get` AS roles FROM `access` WHERE `name` = ?').get('User') as any;
  return String(row?.roles ?? '');
}

describe('seedSqliteDatabase 模式', () => {
  const dbs: DatabaseSync[] = [];

  function trackedDb(): DatabaseSync {
    const db = newDb();
    dbs.push(db);
    return db;
  }

  afterAll(() => {
    for (const db of dbs) {
      db.close();
    }
  });

  it('always（缺省第二参数）：完整灌入，重复执行不重复', () => {
    const db = trackedDb();
    seedSqliteDatabase(db);
    expect(count(db, 'User')).toBe(8);
    expect(count(db, 'access')).toBe(13);
    expect(count(db, 'request')).toBe(7);
    seedSqliteDatabase(db);
    expect(count(db, 'User')).toBe(8);
    expect(count(db, 'access')).toBe(13);
    expect(userGetRoles(db)).toContain('UNKNOWN');
  });

  it('always：修改过的权限被重灌覆盖（现状行为）', () => {
    const db = trackedDb();
    seedSqliteDatabase(db);
    db.prepare('UPDATE `access` SET `get` = ? WHERE `name` = ?').run('["ADMIN"]', 'User');
    expect(userGetRoles(db)).toBe('["ADMIN"]');
    seedSqliteDatabase(db);
    expect(userGetRoles(db)).toContain('ADMIN');
    expect(userGetRoles(db)).toContain('UNKNOWN');
    expect(count(db, 'access')).toBe(13);
  });

  it('auto：首库完整灌入，重复执行不覆盖已有权限', () => {
    const db = trackedDb();
    seedSqliteDatabase(db, 'auto');
    expect(count(db, 'User')).toBe(8);
    expect(count(db, 'access')).toBe(13);
    expect(count(db, 'request')).toBe(7);

    db.prepare('UPDATE `access` SET `get` = ? WHERE `name` = ?').run('["ADMIN"]', 'User');
    seedSqliteDatabase(db, 'auto');
    expect(userGetRoles(db)).toBe('["ADMIN"]');
    expect(count(db, 'access')).toBe(13);
    expect(count(db, 'User')).toBe(8);
  });

  it('auto：清空 access/request 后重复执行会重新灌入默认数据', () => {
    const db = trackedDb();
    seedSqliteDatabase(db, 'auto');
    db.exec('DELETE FROM `access`');
    db.exec('DELETE FROM `request`');
    seedSqliteDatabase(db, 'auto');
    expect(count(db, 'access')).toBe(13);
    expect(count(db, 'request')).toBe(7);
  });

  it('never：只建表不写任何数据', () => {
    const db = trackedDb();
    seedSqliteDatabase(db, 'never');
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as any[];
    const names = tables.map((row) => row.name);
    expect(names).toEqual(expect.arrayContaining(['User', 'access', 'request', 'document', 'table']));
    expect(count(db, 'User')).toBe(0);
    expect(count(db, 'access')).toBe(0);
    expect(count(db, 'request')).toBe(0);
  });

  it('DatabaseService 配置 seed:false 仍然不建任何表', async () => {
    const fakeConfig = {
      get: (key: string) =>
        key === 'database' ? { type: 'sqlite', database: ':memory:', seed: false } : undefined,
    } as unknown as ConfigService;
    const service = new DatabaseService(fakeConfig);
    await service.onModuleInit();
    try {
      expect(await service.getTables()).toEqual([]);
    } finally {
      await service.close();
    }
  });
});
