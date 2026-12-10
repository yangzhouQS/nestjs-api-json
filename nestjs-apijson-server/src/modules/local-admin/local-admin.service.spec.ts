/**
 * 本地管理通道测试：13 个方法的成功路径 + 参数校验 + ACCESS_TABLE_MISSING + 权限/令牌即时生效
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createSqliteTestApp, closeSqliteTestApp, SqliteTestContext } from '@/test/sqlite-test.util';
import { LocalAdminService } from './local-admin.service';
import {
  AccessListResult,
  AccessRow,
  CacheFlushResult,
  CacheStatsResult,
  DataPageResult,
  InitSchemaResult,
  IssueTokenResult,
  ServerInfoResult,
  TableSchemaResult,
  TablesListResult,
} from './local-admin.types';

let ctx: SqliteTestContext;
let admin: LocalAdminService;

/** 构造合法权限行（默认 7 列全部仅 OWNER） */
function accessRow(name: string, overrides: Partial<AccessRow> = {}): AccessRow {
  return {
    name,
    get: ['OWNER'],
    head: ['OWNER'],
    gets: ['OWNER'],
    heads: ['OWNER'],
    post: ['OWNER'],
    put: ['OWNER'],
    delete: ['OWNER'],
    ...overrides,
  };
}

beforeAll(async () => {
  ctx = await createSqliteTestApp();
  admin = ctx.app.get(LocalAdminService);
});

afterAll(async () => {
  await closeSqliteTestApp(ctx);
});

describe('LocalAdminService.call', () => {
  it('未知方法抛 UNKNOWN_METHOD', async () => {
    await expect(admin.call('no.such.method')).rejects.toMatchObject({ code: 'UNKNOWN_METHOD' });
  });

  it('server.info：返回注入的启动信息与数据库概览', async () => {
    admin.setServerInfo({ baseUrl: 'http://127.0.0.1:39999', port: 39999, startedAt: 1702118400000 });
    const info = (await admin.call('server.info')) as ServerInfoResult;
    expect(info.baseUrl).toBe('http://127.0.0.1:39999');
    expect(info.port).toBe(39999);
    expect(info.dbType).toBe('sqlite');
    expect(info.dbName).toBe(':memory:');
    expect(info.dbVersion).toMatch(/^SQLite \d+\.\d+/);
    expect(info.startedAt).toBe(1702118400000);
  });

  it('server.shutdown：返回 { ok: true }（未注册停机回调时不影响应用）', async () => {
    await expect(admin.call('server.shutdown')).resolves.toEqual({ ok: true });
  });

  it('db.testConnection：SQLite 内存库探测成功', async () => {
    const result = await admin.call('db.testConnection', { type: 'sqlite', storage: ':memory:' });
    expect(result).toMatchObject({ ok: true });
    expect((result as { version?: string }).version).toMatch(/^SQLite/);
  });

  it('db.testConnection：非法配置抛 INVALID_PARAMS', async () => {
    await expect(admin.call('db.testConnection', { type: 'oracle' })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('db.testConnection', { type: 'mysql' })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('db.testConnection', 'not-object')).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
  });

  it('access.list：返回 13 行解析后的角色数组，默认无未配置表', async () => {
    const list = (await admin.call('access.list')) as AccessListResult;
    expect(list.rows).toHaveLength(13);
    const user = list.rows.find((row) => row.name === 'User');
    expect(user).toBeDefined();
    expect(user!.get).toContain('UNKNOWN');
    expect(user!.gets).toContain('LOGIN');
    expect(user!.gets).not.toContain('UNKNOWN');
    const report = list.rows.find((row) => row.name === 'Report');
    expect(report!.fakeDelete).toMatchObject({ deletedKey: 'deleted', deletedValue: 1 });
    expect(list.unconfiguredTables).toEqual([]);
  });

  it('access.list：新表出现在未配置表列表', async () => {
    ctx.sqlite.exec('CREATE TABLE `Extra` (`id` INTEGER PRIMARY KEY, `label` TEXT)');
    const list = (await admin.call('access.list')) as AccessListResult;
    expect(list.unconfiguredTables).toContain('Extra');
  });

  it('access.save：无 id 按 name 更新并立即重载权限', async () => {
    const result = await admin.call('access.save', {
      upsert: [accessRow('User', { get: ['OWNER', 'ADMIN'] })],
      remove: [],
    });
    expect(result).toMatchObject({ ok: true });
    expect(typeof (result as { appliedAt: number }).appliedAt).toBe('number');

    const query = await ctx.database.query('SELECT `get` FROM `access` WHERE `name` = ?', ['User']);
    expect((query as any).rows[0].get).toBe('["OWNER","ADMIN"]');
    expect(ctx.metadata.getAllowedRoles('User', 'GET')).toEqual(['OWNER', 'ADMIN']);
  });

  it('access.save：带 id 按 id 更新', async () => {
    const list = (await admin.call('access.list')) as AccessListResult;
    const login = list.rows.find((row) => row.name === 'Login');
    expect(login).toBeDefined();
    await admin.call('access.save', {
      upsert: [accessRow('Login', { id: login!.id, get: ['OWNER'] })],
      remove: [],
    });
    const query = await ctx.database.query('SELECT `get` FROM `access` WHERE `id` = ?', [login!.id]);
    expect((query as any).rows[0].get).toBe('["OWNER"]');
  });

  it('access.save：游客请求立即按新权限执行（200 -> 407）', async () => {
    await ctx.cache.flush();
    const before = await ctx.get('/get', { table: 'Moment', id: 1 });
    expect(before.body.code).toBe(200);

    await admin.call('access.save', {
      upsert: [accessRow('Moment', { get: ['OWNER'] })],
      remove: [],
    });
    await ctx.cache.flush();
    const after = await ctx.get('/get', { table: 'Moment', id: 1 });
    expect(after.body.code).toBe(407);
  });

  it('access.save：插入新配置行（含假删）并按 remove 删除', async () => {
    await admin.call('access.save', {
      upsert: [accessRow('Extra', {
        get: ['UNKNOWN'],
        fakeDelete: { deletedKey: 'deleted', deletedValue: 1 },
      })],
      remove: [],
    });
    const list = (await admin.call('access.list')) as AccessListResult;
    const extra = list.rows.find((row) => row.name === 'Extra');
    expect(extra).toBeDefined();
    expect(extra!.get).toEqual(['UNKNOWN']);
    expect(extra!.fakeDelete).toMatchObject({ deletedKey: 'deleted', deletedValue: 1 });
    expect(list.unconfiguredTables).not.toContain('Extra');

    await admin.call('access.save', { upsert: [], remove: ['Extra'] });
    const after = (await admin.call('access.list')) as AccessListResult;
    expect(after.rows.find((row) => row.name === 'Extra')).toBeUndefined();
    expect(after.unconfiguredTables).toContain('Extra');
  });

  it('access.save：非法角色/表名/形状抛 INVALID_PARAMS 且不改库', async () => {
    const before = (await admin.call('access.list')) as AccessListResult;
    await expect(
      admin.call('access.save', { upsert: [accessRow('User', { get: ['HACKER'] })], remove: [] }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(
      admin.call('access.save', { upsert: [accessRow('bad-name')], remove: [] }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(
      admin.call('access.save', { upsert: [accessRow('User', { fakeDelete: { deletedKey: '' } as any })], remove: [] }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(admin.call('access.save', { upsert: 'not-array' })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    const after = (await admin.call('access.list')) as AccessListResult;
    expect(after.rows).toHaveLength(before.rows.length);
  });

  it('access.resetDefaults：恢复默认权限与写校验结构并重载', async () => {
    const result = await admin.call('access.resetDefaults');
    expect(result).toEqual({ ok: true });
    expect(ctx.metadata.getAllowedRoles('Moment', 'GET')).toContain('UNKNOWN');
    expect(ctx.metadata.getAllowedRoles('User', 'GET')).toContain('UNKNOWN');
    expect(ctx.metadata.getRequestStructure('User')).toBeDefined();
    const list = (await admin.call('access.list')) as AccessListResult;
    expect(list.rows).toHaveLength(13);
  });

  it('tables.list：返回表名与行数', async () => {
    const result = (await admin.call('tables.list')) as TablesListResult;
    const user = result.tables.find((table) => table.name === 'User');
    expect(user).toBeDefined();
    expect(user!.rowCount).toBe(8);
    const access = result.tables.find((table) => table.name === 'access');
    expect(access!.rowCount).toBe(13);
  });

  it('tables.schema：列三布尔与索引准确', async () => {
    const schema = (await admin.call('tables.schema', { table: 'User' })) as TableSchemaResult;
    const idColumn = schema.columns.find((column) => column.name === 'id');
    expect(idColumn).toMatchObject({ name: 'id', type: 'integer', primaryKey: true, autoIncrement: true });
    // SQLite 对 INTEGER PRIMARY KEY AUTOINCREMENT 的 PRAGMA notnull 为 0，按现有 getTableSchema 映射为可空
    expect(idColumn!.nullable).toBe(true);
    const nameColumn = schema.columns.find((column) => column.name === 'name');
    expect(nameColumn!.nullable).toBe(false);
    const tagColumn = schema.columns.find((column) => column.name === 'tag');
    expect(tagColumn!.nullable).toBe(true);
    expect(schema.indexes.some((index) => index.unique && index.columns.includes('id'))).toBe(true);
  });

  it('tables.schema：非法表名与不存在的表抛 INVALID_PARAMS', async () => {
    await expect(admin.call('tables.schema', { table: 'User; DROP TABLE User' })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('tables.schema', { table: 'NoSuchTable' })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('tables.schema', {})).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  it('data.page：按主键升序分页返回原始行值', async () => {
    const page1 = (await admin.call('data.page', { table: 'User', page: 1, pageSize: 5 })) as DataPageResult;
    expect(page1.total).toBe(8);
    expect(page1.rows).toHaveLength(5);
    expect(page1.rows[0].id).toBe(1);
    expect(page1.page).toBe(1);
    expect(page1.pageSize).toBe(5);

    const page2 = (await admin.call('data.page', { table: 'User', page: 2, pageSize: 5 })) as DataPageResult;
    expect(page2.rows).toHaveLength(3);
    expect(page2.rows[0].id).toBe(6);
  });

  it('data.page：page/pageSize/表名校验抛 INVALID_PARAMS', async () => {
    await expect(admin.call('data.page', { table: 'User', page: 0, pageSize: 5 })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('data.page', { table: 'User', page: 1, pageSize: 0 })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('data.page', { table: 'User', page: 1, pageSize: 201 })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('data.page', { table: 'User', page: 1.5, pageSize: 5 })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('data.page', { table: 'bad-name', page: 1, pageSize: 5 })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('data.page', { table: 'NoSuchTable', page: 1, pageSize: 5 })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
  });

  it('auth.issueToken：签发 OWNER 令牌并能通过真实请求鉴权（游客为 407）', async () => {
    const result = (await admin.call('auth.issueToken', { role: 'OWNER', id: 1 })) as IssueTokenResult;
    expect(typeof result.token).toBe('string');
    expect(result.expiresAt).toBeGreaterThan(Date.now());

    await ctx.cache.flush();
    const withToken = await request(ctx.app.getHttpServer())
      .get('/get')
      .query({ table: 'Privacy', id: 1 })
      .set('Authorization', `Bearer ${result.token}`);
    expect(withToken.body.code).toBe(200);

    const visitor = await ctx.get('/get', { table: 'Privacy', id: 1 });
    expect(visitor.body.code).toBe(407);
  });

  it('auth.issueToken：省略 id 按 0 签发，非法角色/id 抛 INVALID_PARAMS', async () => {
    const result = (await admin.call('auth.issueToken', { role: 'LOGIN' })) as IssueTokenResult;
    expect(typeof result.token).toBe('string');
    await expect(admin.call('auth.issueToken', { role: 'HACKER' })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('auth.issueToken', { role: 'OWNER', id: 0 })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('auth.issueToken', { role: 'OWNER', id: 1.5 })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(admin.call('auth.issueToken', 'bad')).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  it('cache.stats：返回条目数与命中/未命中计数', async () => {
    await ctx.cache.set('admin-spec-key', 'value');
    await ctx.cache.get('admin-spec-key');
    await ctx.cache.get('admin-spec-key-missing');
    const stats = (await admin.call('cache.stats')) as CacheStatsResult;
    expect(stats.entries).toBeGreaterThanOrEqual(1);
    expect(stats.hits).toBeGreaterThanOrEqual(1);
    expect(stats.misses).toBeGreaterThanOrEqual(1);
  });

  it('cache.flush：清除全部缓存并返回清除前条目数', async () => {
    await ctx.cache.set('admin-spec-key-2', 'value');
    const keysBefore = await ctx.cache.keys();
    const result = (await admin.call('cache.flush')) as CacheFlushResult;
    expect(result.removed).toBe(keysBefore.length);
    expect(await ctx.cache.keys()).toEqual([]);
  });

  it('access 表不存在：access.list/save/resetDefaults 抛 ACCESS_TABLE_MISSING', async () => {
    ctx.sqlite.exec('DROP TABLE `access`');
    await expect(admin.call('access.list')).rejects.toMatchObject({
      code: 'ACCESS_TABLE_MISSING',
      message: '权限表不存在，请先初始化系统表',
    });
    await expect(admin.call('access.save', { upsert: [], remove: [] })).rejects.toMatchObject({
      code: 'ACCESS_TABLE_MISSING',
    });
    await expect(admin.call('access.resetDefaults')).rejects.toMatchObject({
      code: 'ACCESS_TABLE_MISSING',
    });
  });

  it('system.initSchema：删表后重建并写入默认数据', async () => {
    ctx.sqlite.exec('DROP TABLE `request`');
    const result = (await admin.call('system.initSchema')) as InitSchemaResult;
    expect(result.created).toEqual(expect.arrayContaining(['access', 'request']));
    expect(result.seeded).toEqual(expect.arrayContaining(['access', 'request']));

    const list = (await admin.call('access.list')) as AccessListResult;
    expect(list.rows).toHaveLength(13);
    // Extra 表在前序用例创建且未配置，是唯一未配置表
    expect(list.unconfiguredTables).toEqual(['Extra']);
    expect(ctx.metadata.getAllowedRoles('User', 'GET')).toContain('UNKNOWN');
    expect(ctx.metadata.getRequestStructure('User')).toBeDefined();

    // 已有数据时重复执行：不重建不重灌
    const again = (await admin.call('system.initSchema')) as InitSchemaResult;
    expect(again.created).toEqual([]);
    expect(again.seeded).toEqual([]);
  });
});
