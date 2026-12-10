import * as mysql from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, testConnectionWith, type ServerLogEntry, type StartedServer } from '@/bootstrap/create-server';
import { DatabaseService } from '@/modules/database/database.service';

// MySQL 集成测试：只在显式提供连接信息时运行（npm run test:mysql）。
// 会在目标实例上创建一个随机命名的数据库与两个临时账号，结束后全部删除。
const host = process.env.APIJSON_TEST_MYSQL_HOST || '127.0.0.1';
const port = Number(process.env.APIJSON_TEST_MYSQL_PORT || 0);
const adminUser = process.env.APIJSON_TEST_MYSQL_USER || 'root';
const adminPassword = process.env.APIJSON_TEST_MYSQL_PASSWORD || '';
if (!port) {
  throw new Error(
    'MySQL 集成测试需要环境变量 APIJSON_TEST_MYSQL_PORT（可选 APIJSON_TEST_MYSQL_HOST / _USER / _PASSWORD），请通过 npm run test:mysql 运行',
  );
}

const database = `apijson_test_${Date.now()}`;
const SSL_USER = 'apijson_ssl_user';
const SSL_PASSWORD = 'apijson-ssl-pass';
const PLAIN_USER = 'apijson_plain_user';
const PLAIN_PASSWORD = 'apijson-plain-pass';
const READ_ROLES = ['UNKNOWN', 'LOGIN', 'CONTACT', 'CIRCLE', 'OWNER', 'ADMIN'];
const WRITE_ROLES = ['OWNER', 'ADMIN'];
const ITEM_TOTAL = 25;

const errorLogs: ServerLogEntry[] = [];

type AnyBody = Record<string, any>;

function applyEnv(user: string, password: string, ssl: boolean): void {
  Object.assign(process.env, {
    DB_TYPE: 'mysql',
    DB_HOST: host,
    DB_PORT: String(port),
    DB_USERNAME: user,
    DB_PASSWORD: password,
    DB_DATABASE: database,
    DB_SSL: ssl ? 'true' : 'false',
    IGNORE_ENV_FILE: 'true',
    LOCAL_ADMIN: '1',
    JWT_SECRET: 'mysql-integration-secret',
    CACHE_TYPE: 'memory',
  });
}

function startServer(): Promise<StartedServer> {
  return createServer({
    host: '127.0.0.1',
    port: 0,
    globalPrefix: '',
    corsOrigins: false,
    allowedHosts: false,
    log: (entry) => {
      if (entry.level === 'error') errorLogs.push(entry);
    },
  });
}

async function post(server: StartedServer, endpoint: string, body: AnyBody, token?: string): Promise<AnyBody> {
  const response = await fetch(`${server.baseUrl}/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return (await response.json()) as AnyBody;
}

const itemsOf = (body: AnyBody): AnyBody[] => (Array.isArray(body['[]']) ? body['[]'] : []).map((row: AnyBody) => row.app_item);

async function createBusinessTables(connection: mysql.Connection): Promise<void> {
  await connection.query(`CREATE TABLE app_item (
     id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
     owner_id INT NOT NULL,
     title VARCHAR(200) NOT NULL,
     price DECIMAL(10,2) NULL,
     tags JSON NULL,
     is_deleted TINYINT NOT NULL DEFAULT 0,
     created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     KEY idx_app_item_owner (owner_id)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await connection.query(`CREATE TABLE app_note (
     id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
     item_id INT NOT NULL,
     body VARCHAR(500) NOT NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  const items = [];
  for (let n = 1; n <= ITEM_TOTAL; n += 1) {
    const tags = n % 3 === 0 ? null : n % 3 === 1 ? ['a', 'b'] : ['c'];
    items.push([n % 5 + 1, n % 4 === 0 ? `条目-${n}` : `item-${n}`, n * 1.5, tags ? JSON.stringify(tags) : null, '2026-01-01 00:00:00']);
  }
  await connection.query('INSERT INTO app_item (owner_id, title, price, tags, created_at) VALUES ?', [items]);
  const notes = [];
  for (let n = 1; n <= 10; n += 1) notes.push([(n % 12) + 1, `note-${n}`]);
  await connection.query('INSERT INTO app_note (item_id, body) VALUES ?', [notes]);
}

describe('MySQL 集成：权限表缺失与初始化', () => {
  let admin: mysql.Connection;
  let server: StartedServer;

  beforeAll(async () => {
    admin = await mysql.createConnection({ host, port, user: adminUser, password: adminPassword, charset: 'utf8mb4' });
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`);
    await admin.query(`USE \`${database}\``);
    await createBusinessTables(admin);
    applyEnv(adminUser, adminPassword, false);
    server = await startServer();
  });

  afterAll(async () => {
    await server?.close();
    await admin?.end();
  });

  it('连接测试成功并返回版本号', async () => {
    const result = await testConnectionWith({ type: 'mysql', host, port, user: adminUser, password: adminPassword, database });
    expect(result.ok).toBe(true);
    expect(result.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('权限表不存在时请求默认拒绝，管理方法给出明确错误码', async () => {
    const denied = await post(server, 'get', { app_item: { id: 1 } });
    expect(denied.code).not.toBe(200);
    expect(denied.msg).toContain('权限配置不可用');
    await expect(server.admin!.call('access.list')).rejects.toMatchObject({ code: 'ACCESS_TABLE_MISSING' });
  });

  it('system.initSchema 建表并写入默认数据后权限可读，未配置的业务表被列出', async () => {
    const init = (await server.admin!.call('system.initSchema')) as { created: string[]; seeded: string[] };
    expect(init.created).toEqual(expect.arrayContaining(['access', 'request']));
    expect(init.seeded).toEqual(expect.arrayContaining(['access']));
    const list = (await server.admin!.call('access.list')) as { rows: AnyBody[]; unconfiguredTables: string[] };
    expect(list.rows.length).toBeGreaterThan(0);
    expect(list.unconfiguredTables).toEqual(expect.arrayContaining(['app_item', 'app_note']));
  });

  it('resetDefaults 与 save 在 MySQL 上生效', async () => {
    expect(await server.admin!.call('access.resetDefaults')).toEqual({ ok: true });
    await server.admin!.call('access.save', {
      upsert: [
        { name: 'app_item', get: READ_ROLES, head: READ_ROLES, gets: READ_ROLES, heads: READ_ROLES, post: WRITE_ROLES, put: WRITE_ROLES, delete: WRITE_ROLES },
        { name: 'app_note', get: READ_ROLES, head: READ_ROLES, gets: READ_ROLES, heads: READ_ROLES, post: WRITE_ROLES, put: WRITE_ROLES, delete: WRITE_ROLES },
      ],
      remove: [],
    });
    const list = (await server.admin!.call('access.list')) as { rows: AnyBody[]; unconfiguredTables: string[] };
    expect(list.rows.some((row) => row.name === 'app_item')).toBe(true);
    expect(list.unconfiguredTables).not.toContain('app_item');
  });
});

describe('MySQL 集成：方言下的读写', () => {
  let server: StartedServer;
  let owner: string;
  let nextId = ITEM_TOTAL + 1;

  beforeAll(async () => {
    applyEnv(adminUser, adminPassword, false);
    server = await startServer();
    await server.admin!.call('system.initSchema');
    await server.admin!.call('access.save', {
      upsert: [
        { name: 'app_item', get: READ_ROLES, head: READ_ROLES, gets: READ_ROLES, heads: READ_ROLES, post: WRITE_ROLES, put: WRITE_ROLES, delete: WRITE_ROLES },
        { name: 'app_note', get: READ_ROLES, head: READ_ROLES, gets: READ_ROLES, heads: READ_ROLES, post: WRITE_ROLES, put: WRITE_ROLES, delete: WRITE_ROLES },
      ],
      remove: [],
    });
    owner = ((await server.admin!.call('auth.issueToken', { role: 'OWNER', id: 1 })) as { token: string }).token;
  });

  afterAll(async () => {
    await server?.close();
  });

  it('单行查询：中文、JSON 列与日期时间按库内字符串返回', async () => {
    const single = await post(server, 'get', { app_item: { id: 4 } });
    expect(single.code).toBe(200);
    expect(single.app_item).toMatchObject({ id: 4, owner_id: 5, title: '条目-4', price: '6.00', created_at: '2026-01-01 00:00:00' });
    expect(single.app_item.tags).toEqual(['a', 'b']);
  });

  it('分页、排序与 HEAD 计数', async () => {
    const page = await post(server, 'gets', { '[]': { count: 5, page: 0, app_item: { '@order': 'id-' } } });
    expect(page.code).toBe(200);
    expect(page.total).toBe(ITEM_TOTAL);
    expect(itemsOf(page).map((row) => row.id)).toEqual([25, 24, 23, 22, 21]);
    const head = await post(server, 'head', { '[]': { app_item: {} } });
    expect(Number(head.total)).toBe(ITEM_TOTAL);
  });

  it('空数组的 IN 与 NOT IN 不会生成非法的 IN ()', async () => {
    const empty = await post(server, 'gets', { '[]': { app_item: { 'id{}': [] } } });
    expect(empty.code).toBe(200);
    expect(empty.total).toBe(0);
    const negated = await post(server, 'gets', { '[]': { count: 0, app_item: { 'id!{}': [] } } });
    expect(negated.code).toBe(200);
    expect(Number(negated.total)).toBe(ITEM_TOTAL);
  });

  it('条件运算符：IN、NOT IN、BETWEEN、LIKE、REGEXP、@combine', async () => {
    const cases: Array<[AnyBody, number]> = [
      [{ 'id{}': [1, 2, 3] }, 3],
      [{ 'id!{}': Array.from({ length: ITEM_TOTAL - 1 }, (_, index) => index + 1) }, 1],
      [{ 'id%': '5,10' }, 6],
      [{ 'title$': '%7%' }, 2],
      [{ 'title~': '^item-1[0-9]$' }, 8],
      [{ owner_id: 1, 'price>': 20, '@combine': 'owner_id | price>' }, 14],
    ];
    for (const [condition, expected] of cases) {
      const body = await post(server, 'gets', { '[]': { count: 0, app_item: condition } });
      expect(body.code).toBe(200);
      expect(Number(body.total)).toBe(expected);
    }
  });

  it('JSON 运算符：数组包含与路径存在', async () => {
    const contains = await post(server, 'gets', { '[]': { count: 0, app_item: { 'tags<>': ['a'] } } });
    expect(contains.code).toBe(200);
    expect(Number(contains.total)).toBe(9);
    const exists = await post(server, 'gets', { '[]': { count: 0, app_item: { 'tags}{': '$[0]' } } });
    expect(exists.code).toBe(200);
    expect(Number(exists.total)).toBe(17);
  });

  it('聚合：GROUP BY 配合表达式与列别名两种 HAVING 写法', async () => {
    for (const having of ['count(id) > 0', 'cnt > 0']) {
      const body = await post(server, 'gets', {
        '[]': { app_item: { '@column': 'owner_id,count(id):cnt', '@group': 'owner_id', '@having': having, '@order': 'owner_id+' } },
      });
      expect(body.code).toBe(200);
      expect(Number(body.total)).toBe(5);
      expect(itemsOf(body).map((row) => row.owner_id)).toEqual([1, 2, 3, 4, 5]);
      expect(itemsOf(body).every((row) => Number(row.cnt) === 5)).toBe(true);
    }
  });

  it('子查询、JOIN 与引用赋值', async () => {
    const subquery = await post(server, 'gets', { '[]': { count: 0, app_item: { 'id{}': { from: 'app_note', 'item_id>': 0, '@column': 'item_id' } } } });
    expect(Number(subquery.total)).toBe(10);
    const appJoin = await post(server, 'get', { app_item: { id: 2, '@join': '@/app_note/id/item_id' } });
    expect(appJoin.app_item.app_note).toMatchObject({ item_id: 2, body: 'note-1' });
    const sqlJoin = await post(server, 'get', { app_item: { id: 2, '@join': '</app_note/id/item_id@', '@column': '*,app_note.body:note' } });
    expect(sqlJoin.app_item.note).toBe('note-1');
    const reference = await post(server, 'get', { app_item: { id: 2 }, app_note: { 'item_id@': '/app_item/id' } });
    expect(reference.app_note).toMatchObject({ item_id: 2, body: 'note-1' });
  });

  it('事务写入：新增、更新、批量新增与物理删除，批量新增返回正确的起始 id', async () => {
    const created = await post(server, 'post', { app_item: { owner_id: 9, title: '新增条目-中文', price: 9.5, tags: '["z"]' } }, owner);
    expect(created.code).toBe(200);
    expect(created.app_item).toEqual({ count: 1, id: nextId });
    const readBack = await post(server, 'get', { app_item: { id: nextId } });
    expect(readBack.app_item.title).toBe('新增条目-中文');
    expect(readBack.app_item.tags).toEqual(['z']);

    const firstBatchId = nextId + 1;
    const batch = await post(server, 'post', {
      app_item: [{ owner_id: 7, title: '批量-1' }, { owner_id: 7, title: '批量-2' }, { owner_id: 7, title: '批量-3' }],
    }, owner);
    expect(batch.code).toBe(200);
    expect(batch.app_item).toEqual({ count: 3, id: firstBatchId });

    const updated = await post(server, 'put', { app_item: { id: firstBatchId, title: '更新后的标题' } }, owner);
    expect(updated.app_item.count).toBe(1);
    const deleted = await post(server, 'delete', { app_item: { id: nextId } }, owner);
    expect(deleted.app_item.count).toBe(1);
    nextId = firstBatchId;
  });

  it('假删：DELETE 转为更新，读接口过滤已删除的行', async () => {
    await server.admin!.call('access.save', {
      upsert: [{ name: 'app_item', get: READ_ROLES, head: READ_ROLES, gets: READ_ROLES, heads: READ_ROLES, post: WRITE_ROLES, put: WRITE_ROLES, delete: WRITE_ROLES, fakeDelete: { deletedKey: 'is_deleted', deletedValue: 1 } }],
      remove: [],
    });
    const before = await post(server, 'gets', { '[]': { count: 0, app_item: {} } });
    const removed = await post(server, 'delete', { app_item: { id: nextId } }, owner);
    expect(removed.app_item.count).toBe(1);
    const gone = await post(server, 'get', { app_item: { id: nextId } });
    expect(gone.app_item?.id).toBeUndefined();
    const after = await post(server, 'gets', { '[]': { count: 0, app_item: {} } });
    expect(Number(after.total)).toBe(Number(before.total) - 1);
    // 用 OR 组合也不能让强制过滤失效
    const combined = await post(server, 'gets', { '[]': { count: 0, app_item: { 'id>': 0, 'id<': 999, '@combine': 'id> | id<' } } });
    expect(combined.code).toBe(200);
    expect(Number(combined.total)).toBe(Number(after.total));
  });

  it('管理方法：表清单、表结构与索引、分页数据', async () => {
    const tables = (await server.admin!.call('tables.list')) as { tables: { name: string; rowCount: number | null }[] };
    const item = tables.tables.find((table) => table.name === 'app_item');
    expect(item?.rowCount).toBe(ITEM_TOTAL + 3);

    const schema = (await server.admin!.call('tables.schema', { table: 'app_item' })) as {
      columns: { name: string; primaryKey: boolean; autoIncrement: boolean; nullable: boolean; type: string }[];
      indexes: { name: string; columns: string[]; unique: boolean }[];
    };
    expect(schema.columns.map((column) => column.name)).toEqual(['id', 'owner_id', 'title', 'price', 'tags', 'is_deleted', 'created_at']);
    expect(schema.columns.find((column) => column.name === 'id')).toMatchObject({ primaryKey: true, autoIncrement: true });
    expect(schema.columns.find((column) => column.name === 'tags')).toMatchObject({ nullable: true });
    expect(schema.indexes).toEqual(expect.arrayContaining([
      { name: 'PRIMARY', columns: ['id'], unique: true },
      { name: 'idx_app_item_owner', columns: ['owner_id'], unique: false },
    ]));

    const page = (await server.admin!.call('data.page', { table: 'app_item', page: 2, pageSize: 10 })) as { rows: AnyBody[]; total: number };
    expect(page.total).toBe(ITEM_TOTAL + 3);
    expect(page.rows.map((row) => row.id)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  });
});

describe('MySQL 集成：账号与 SSL', () => {
  let admin: mysql.Connection;
  const servers: StartedServer[] = [];

  beforeAll(async () => {
    admin = await mysql.createConnection({ host, port, user: adminUser, password: adminPassword, database, charset: 'utf8mb4' });
    await admin.query(`CREATE USER IF NOT EXISTS '${SSL_USER}'@'%' IDENTIFIED WITH mysql_native_password BY '${SSL_PASSWORD}' REQUIRE SSL`);
    await admin.query(`GRANT ALL PRIVILEGES ON \`${database}\`.* TO '${SSL_USER}'@'%'`);
    await admin.query(`CREATE USER IF NOT EXISTS '${PLAIN_USER}'@'%' IDENTIFIED WITH mysql_native_password BY '${PLAIN_PASSWORD}'`);
    await admin.query(`GRANT ALL PRIVILEGES ON \`${database}\`.* TO '${PLAIN_USER}'@'%'`);
    // 后续用例要验证“权限表缺失时默认拒绝”，先移除前面用例建好的系统表
    await admin.query('DROP TABLE IF EXISTS `access`, `request`');
  });

  afterAll(async () => {
    for (const server of servers) await server.close();
    if (admin) {
      await admin.query(`DROP USER IF EXISTS '${SSL_USER}'@'%'`);
      await admin.query(`DROP USER IF EXISTS '${PLAIN_USER}'@'%'`);
      await admin.query(`DROP DATABASE IF EXISTS \`${database}\``);
      await admin.end();
    }
  });

  it('连接测试遵守账号的 SSL 要求', async () => {
    const base = { type: 'mysql' as const, host, port, user: SSL_USER, database };
    expect((await testConnectionWith({ ...base, password: SSL_PASSWORD, ssl: false })).ok).toBe(false);
    expect((await testConnectionWith({ ...base, password: SSL_PASSWORD, ssl: true })).ok).toBe(true);
  });

  it('服务端按配置的用户名与密码连接，而不是回落到 root', async () => {
    applyEnv(PLAIN_USER, PLAIN_PASSWORD, false);
    const plain = await startServer();
    servers.push(plain);
    const info = (await plain.admin!.call('server.info')) as { dbType: string; dbName: string };
    expect(info).toMatchObject({ dbType: 'mysql', dbName: database });
    const page = (await plain.admin!.call('data.page', { table: 'app_item', page: 1, pageSize: 1 })) as { total: number };
    expect(page.total).toBe(ITEM_TOTAL + 3);
    const who = (await plain.app.get(DatabaseService, { strict: false }).query('SELECT CURRENT_USER() AS who')) as {
      rows: { who: string }[];
    };
    expect(who.rows[0].who.startsWith(`${PLAIN_USER}@`)).toBe(true);
  });

  it('开启 SSL 后服务端能通过要求加密连接的账号工作', async () => {
    applyEnv(SSL_USER, SSL_PASSWORD, true);
    const secure = await startServer();
    servers.push(secure);
    const denied = await post(secure, 'get', { app_item: { id: 1 } });
    expect(denied.code).not.toBe(200);
    expect(denied.msg).toContain('权限配置不可用');
    await secure.admin!.call('system.initSchema');
    await secure.admin!.call('access.save', {
      upsert: [{ name: 'app_item', get: READ_ROLES, head: READ_ROLES, gets: READ_ROLES, heads: READ_ROLES, post: [], put: [], delete: [] }],
      remove: [],
    });
    const single = await post(secure, 'get', { app_item: { id: 2 } });
    expect(single.code).toBe(200);
    expect(single.app_item.title).toBe('item-2');
  });

  it('整个过程中没有未预期的服务端错误日志', () => {
    const unexpected = errorLogs.filter(
      (entry) => !/access' doesn't exist|权限配置不可用/.test(String(entry.message)),
    );
    expect(unexpected.map((entry) => entry.message)).toEqual([]);
  });
});
