/**
 * SQLite 业务数据表种子器
 * 对齐官方 APIJSON 演示库结构，覆盖：
 * - 业务表：User / Privacy / Moment / Comment / Login / Verify / Report（含假删列）
 * - 系统表：access（权限矩阵）/ request（写预校验结构）/ document / function / column / table
 * - 演示数据：用户、动态、评论、登录记录、隐私、举报
 * 模式：always（默认，access/request 清空重灌）/ auto（两表为空才灌）/ never（只执行 DDL）
 */

import { DatabaseSync } from 'node:sqlite';

/** 种子模式：always=每次重灌 access/request（现状）；auto=两表为空才灌；never=只建表 */
export type SeedMode = 'always' | 'auto' | 'never';

// 注意：必须是合法 JSON（双引号），MetadataService 会按 JSON.parse 解析
const ROLE_ALL = '["UNKNOWN","LOGIN","CONTACT","CIRCLE","OWNER","ADMIN"]';
const ROLE_LOGIN_PLUS = '["LOGIN","CONTACT","CIRCLE","OWNER","ADMIN"]';
const ROLE_OWNER_ADMIN = '["OWNER","ADMIN"]';
const ROLE_ADMIN = '["ADMIN"]';

export const SQLITE_SCHEMA_STATEMENTS: string[] = [
  // ---------- 业务表 ----------
  `CREATE TABLE IF NOT EXISTS \`User\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`sex\` INTEGER NOT NULL DEFAULT 0,
    \`name\` TEXT NOT NULL,
    \`tag\` TEXT,
    \`head\` TEXT,
    \`contactIdList\` TEXT,
    \`pictureList\` TEXT,
    \`date\` TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS \`Privacy\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`certified\` INTEGER NOT NULL DEFAULT 0,
    \`phone\` TEXT,
    \`balance\` REAL NOT NULL DEFAULT 0,
    \`password\` TEXT,
    \`userId\` INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS \`Moment\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`userId\` INTEGER NOT NULL,
    \`date\` TEXT,
    \`content\` TEXT,
    \`praiseUserIdList\` TEXT,
    \`pictureList\` TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS \`Comment\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`toId\` INTEGER NOT NULL DEFAULT 0,
    \`userId\` INTEGER NOT NULL,
    \`momentId\` INTEGER NOT NULL,
    \`date\` TEXT,
    \`content\` TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS \`Login\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`userId\` INTEGER NOT NULL,
    \`type\` INTEGER NOT NULL DEFAULT 0,
    \`date\` TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS \`Verify\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`type\` INTEGER NOT NULL DEFAULT 0,
    \`phone\` TEXT,
    \`verify\` TEXT,
    \`date\` TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS \`Report\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`userId\` INTEGER NOT NULL,
    \`reportUserId\` INTEGER,
    \`reason\` TEXT,
    \`url\` TEXT,
    \`date\` TEXT,
    \`deleted\` INTEGER NOT NULL DEFAULT 0
  )`,
  // ---------- 系统表 ----------
  `CREATE TABLE IF NOT EXISTS \`access\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`debug\` INTEGER NOT NULL DEFAULT 0,
    \`name\` TEXT NOT NULL,
    \`alias\` TEXT,
    \`get\` TEXT,
    \`head\` TEXT,
    \`gets\` TEXT,
    \`heads\` TEXT,
    \`post\` TEXT,
    \`put\` TEXT,
    \`delete\` TEXT,
    \`fake_delete\` TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS \`request\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`debug\` INTEGER NOT NULL DEFAULT 0,
    \`table\` TEXT NOT NULL,
    \`structure\` TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS \`document\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`debug\` INTEGER NOT NULL DEFAULT 0,
    \`userId\` INTEGER,
    \`version\` INTEGER NOT NULL DEFAULT 1,
    \`name\` TEXT,
    \`url\` TEXT,
    \`request\` TEXT,
    \`response\` TEXT,
    \`date\` TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS \`function\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`debug\` INTEGER NOT NULL DEFAULT 0,
    \`userId\` INTEGER,
    \`type\` TEXT,
    \`name\` TEXT,
    \`returnType\` TEXT,
    \`arguments\` TEXT,
    \`demo\` TEXT,
    \`date\` TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS \`column\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`table\` TEXT NOT NULL,
    \`column\` TEXT NOT NULL,
    \`type\` TEXT,
    \`length\` INTEGER,
    \`nullable\` INTEGER NOT NULL DEFAULT 1,
    \`default\` TEXT,
    \`comment\` TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS \`table\` (
    \`id\` INTEGER PRIMARY KEY AUTOINCREMENT,
    \`name\` TEXT NOT NULL,
    \`comment\` TEXT
  )`,
];

interface AccessSeedRow {
  name: string;
  alias?: string;
  read: string;
  list: string;
  write: string;
  fakeDelete?: string;
}

/** access 表默认权限数据（角色列为合法 JSON 字符串），供种子器与管理通道共用 */
export const ACCESS_ROWS: AccessSeedRow[] = [
  { name: 'User', read: ROLE_ALL, list: ROLE_LOGIN_PLUS, write: ROLE_OWNER_ADMIN },
  { name: 'Privacy', read: ROLE_OWNER_ADMIN, list: ROLE_OWNER_ADMIN, write: ROLE_OWNER_ADMIN },
  { name: 'Moment', read: ROLE_ALL, list: ROLE_LOGIN_PLUS, write: ROLE_LOGIN_PLUS },
  { name: 'Comment', read: ROLE_ALL, list: ROLE_LOGIN_PLUS, write: ROLE_LOGIN_PLUS },
  { name: 'Login', read: ROLE_OWNER_ADMIN, list: ROLE_OWNER_ADMIN, write: ROLE_OWNER_ADMIN },
  { name: 'Verify', read: ROLE_ADMIN, list: ROLE_ADMIN, write: ROLE_ADMIN },
  { name: 'Report', read: ROLE_LOGIN_PLUS, list: ROLE_LOGIN_PLUS, write: ROLE_LOGIN_PLUS, fakeDelete: '{"deletedKey":"deleted","deletedValue":1}' },
  { name: 'access', read: ROLE_LOGIN_PLUS, list: ROLE_LOGIN_PLUS, write: ROLE_ADMIN },
  { name: 'request', read: ROLE_LOGIN_PLUS, list: ROLE_LOGIN_PLUS, write: ROLE_ADMIN },
  { name: 'document', read: ROLE_LOGIN_PLUS, list: ROLE_LOGIN_PLUS, write: ROLE_ADMIN },
  { name: 'function', read: ROLE_LOGIN_PLUS, list: ROLE_LOGIN_PLUS, write: ROLE_ADMIN },
  { name: 'column', read: ROLE_LOGIN_PLUS, list: ROLE_LOGIN_PLUS, write: ROLE_ADMIN },
  { name: 'table', read: ROLE_LOGIN_PLUS, list: ROLE_LOGIN_PLUS, write: ROLE_ADMIN },
];

/** request 表默认写校验结构数据，供种子器与管理通道共用 */
export const REQUEST_ROWS: Array<{ table: string; structure: Record<string, any> }> = [
  {
    table: 'User',
    structure: {
      INSERT: { NECESSARY: ['name'], DISALLOW: ['id'], UNIQUE: ['name'] },
      UPDATE: { DISALLOW: ['id'] },
      DELETE: {},
    },
  },
  {
    table: 'Privacy',
    structure: {
      INSERT: { NECESSARY: ['phone', 'password'], DISALLOW: ['id', 'balance'], UNIQUE: ['phone'] },
      UPDATE: { DISALLOW: ['balance'] },
      DELETE: {},
    },
  },
  {
    table: 'Moment',
    structure: {
      INSERT: { NECESSARY: ['content'], DISALLOW: ['id'] },
      UPDATE: { DISALLOW: ['praiseUserIdList'] },
      DELETE: {},
    },
  },
  {
    table: 'Comment',
    structure: {
      INSERT: { NECESSARY: ['momentId', 'content'], DISALLOW: ['id'] },
      UPDATE: {},
      DELETE: {},
    },
  },
  {
    table: 'Login',
    structure: {
      INSERT: { NECESSARY: ['userId'], DISALLOW: ['id'] },
      UPDATE: {},
      DELETE: {},
    },
  },
  {
    table: 'Verify',
    structure: {
      INSERT: { NECESSARY: ['phone', 'verify'], DISALLOW: ['id'] },
      UPDATE: {},
      DELETE: {},
    },
  },
  {
    table: 'Report',
    structure: {
      INSERT: { NECESSARY: ['reason'], DISALLOW: ['id'] },
      UPDATE: {},
      DELETE: {},
    },
  },
];

const USER_ROWS: Array<[number, number, string, string | null, string, string, string, string]> = [
  [1, 1, 'Tommy', '健全', 'http://static.apijson.com/1.png', '[2, 3]', '["http://static.apijson.com/1.png"]', '2017-02-01 11:21:50'],
  [2, 1, 'Lemon', '优雅', 'http://static.apijson.com/2.png', '[1, 3]', '["http://static.apijson.com/2.png"]', '2017-02-01 11:21:50'],
  [3, 1, 'Test', '测试账号', 'http://static.apijson.com/3.png', '[1, 2]', '[]', '2017-02-01 11:21:50'],
  [4, 0, 'Tesla', '硅谷钢铁侠', 'http://static.apijson.com/4.png', '[1]', '["http://static.apijson.com/4.png"]', '2017-02-01 11:21:50'],
  [5, 1, 'Ruby', '开朗', 'http://static.apijson.com/5.png', '[]', '[]', '2017-02-01 11:21:50'],
  [6, 0, 'Bill', null, 'http://static.apijson.com/6.png', '[4]', '[]', '2017-02-01 11:21:50'],
  [7, 1, 'Green', '环保', 'http://static.apijson.com/7.png', '[]', '[]', '2017-02-01 11:21:50'],
  [8, 0, 'Jobs', null, 'http://static.apijson.com/8.png', '[4]', '[]', '2017-02-01 11:21:50'],
];

const PRIVACY_ROWS: Array<[number, number, string, number, string, number]> = [
  [1, 1, '13000082001', 98729.15, 'apijson123', 1],
  [2, 1, '13000082002', 581.5, 'apijson123', 2],
  [3, 1, '13000082003', 1987.25, 'apijson123', 3],
  [4, 0, '13000082004', 36520.18, 'apijson123', 4],
  [5, 1, '13000082005', 95.02, 'apijson123', 5],
  [6, 0, '13000082006', 983.3, 'apijson123', 6],
  [7, 1, '13000082007', 17352.6, 'apijson123', 7],
  [8, 0, '13000082008', 853.91, 'apijson123', 8],
];

const MOMENT_ROWS: Array<[number, number, string, string, string, string]> = [
  [1, 1, '2017-02-08 09:26:00', '今天天气很好', '[2, 3]', '["http://static.apijson.com/m1.png"]'],
  [2, 2, '2017-02-08 10:20:00', '学习 APIJSON 中', '[1]', '[]'],
  [3, 1, '2017-02-09 14:10:00', '测试普通数组', '[3, 4]', '["http://static.apijson.com/m3.png"]'],
  [4, 3, '2017-02-09 15:30:00', '说点什么吧', '[]', '[]'],
  [5, 2, '2017-02-10 08:40:00', '世界和平', '[1, 5]', '[]'],
  [6, 4, '2017-02-10 09:10:00', '今天火星发射成功了', '[1, 2, 6]', '["http://static.apijson.com/m6.png"]'],
  [7, 1, '2017-02-11 18:55:00', '周末加班', '[]', '[]'],
  [8, 5, '2017-02-12 12:35:00', '奶茶好喝', '[1]', '[]'],
  [9, 3, '2017-02-13 10:05:00', '新版本发布', '[2, 4, 7]', '[]'],
  [10, 2, '2017-02-14 16:45:00', '情人节快乐', '[1, 3]', '["http://static.apijson.com/m10.png"]'],
  [11, 2, '2017-02-15 19:20:00', '阅读源码中', '[1]', '[]'],
  [12, 7, '2017-02-16 21:00:00', '环保出行', '[1, 8]', '[]'],
  [13, 1, '2017-02-17 07:30:00', '晨跑五公里', '[2]', '[]'],
  [14, 8, '2017-02-18 11:15:00', '新产品发布会', '[1, 5, 6]', '[]'],
  [15, 4, '2017-02-19 13:50:00', '自动驾驶新进展', '[3]', '[]'],
];

const COMMENT_ROWS: Array<[number, number, number, number, string, string]> = [
  [1, 0, 2, 1, '2017-02-08 10:30:00', '天气是很好'],
  [2, 1, 3, 1, '2017-02-08 11:05:00', '确实'],
  [3, 0, 1, 2, '2017-02-08 14:20:00', '一起学习'],
  [4, 0, 4, 3, '2017-02-09 15:40:00', '数组测试通过'],
  [5, 0, 5, 4, '2017-02-09 16:00:00', '不知道说点什么'],
  [6, 0, 6, 6, '2017-02-10 09:30:00', '祝贺火星发射'],
  [7, 6, 1, 6, '2017-02-10 09:35:00', '同贺'],
  [8, 0, 3, 9, '2017-02-13 10:25:00', '新版本功能不错'],
  [9, 0, 7, 10, '2017-02-14 17:00:00', '情人节快乐'],
  [10, 0, 8, 12, '2017-02-16 21:15:00', '支持环保'],
];

const LOGIN_ROWS: Array<[number, number, number, string]> = [
  [1, 1, 0, '2017-02-08 09:20:00'],
  [2, 2, 0, '2017-02-08 10:15:00'],
  [3, 3, 0, '2017-02-09 14:00:00'],
  [4, 1, 1, '2017-02-10 08:30:00'],
];

const REPORT_ROWS: Array<[number, number, number, string, string, string, number]> = [
  [1, 1, 3, '举报原因：广告', 'http://static.apijson.com/r1.png', '2017-02-18 09:00:00', 0],
  [2, 2, 4, '举报原因：垃圾信息', 'http://static.apijson.com/r2.png', '2017-02-19 10:20:00', 0],
  [3, 5, 6, '举报原因：侵权', 'http://static.apijson.com/r3.png', '2017-02-20 15:40:00', 1],
];

export const BUSINESS_TABLES = ['User', 'Privacy', 'Moment', 'Comment', 'Login', 'Verify', 'Report'] as const;

function tableRowCount(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM \`${table}\``).get() as any;
  return Number(row?.cnt ?? 0);
}

function insertBusinessData(db: DatabaseSync): void {
  const insert = (sql: string, rows: any[][]) => {
    const stmt = db.prepare(sql);
    for (const row of rows) {
      stmt.run(...row);
    }
  };

  insert(
    'INSERT INTO `User` (`id`, `sex`, `name`, `tag`, `head`, `contactIdList`, `pictureList`, `date`) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    USER_ROWS,
  );
  insert(
    'INSERT INTO `Privacy` (`id`, `certified`, `phone`, `balance`, `password`, `userId`) VALUES (?, ?, ?, ?, ?, ?)',
    PRIVACY_ROWS,
  );
  insert(
    'INSERT INTO `Moment` (`id`, `userId`, `date`, `content`, `praiseUserIdList`, `pictureList`) VALUES (?, ?, ?, ?, ?, ?)',
    MOMENT_ROWS,
  );
  insert(
    'INSERT INTO `Comment` (`id`, `toId`, `userId`, `momentId`, `date`, `content`) VALUES (?, ?, ?, ?, ?, ?)',
    COMMENT_ROWS,
  );
  insert('INSERT INTO `Login` (`id`, `userId`, `type`, `date`) VALUES (?, ?, ?, ?)', LOGIN_ROWS);
  insert('INSERT INTO `Report` (`id`, `userId`, `reportUserId`, `reason`, `url`, `date`, `deleted`) VALUES (?, ?, ?, ?, ?, ?, ?)', REPORT_ROWS);
}

/** 清空并重灌 access 与 request 两表（SQLite 专用，重置自增序列） */
export function seedAccessAndRequest(db: DatabaseSync): void {
  db.exec('DELETE FROM `access`');
  db.exec('DELETE FROM `sqlite_sequence` WHERE name = \'access\'');
  const accessStmt = db.prepare(
    'INSERT INTO `access` (`id`, `debug`, `name`, `alias`, `get`, `head`, `gets`, `heads`, `post`, `put`, `delete`, `fake_delete`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  ACCESS_ROWS.forEach((row, index) => {
    accessStmt.run(
      index + 1,
      0,
      row.name,
      row.alias ?? null,
      row.read,
      row.read,
      row.list,
      row.list,
      row.write,
      row.write,
      row.write,
      row.fakeDelete ?? null,
    );
  });

  db.exec('DELETE FROM `request`');
  db.exec('DELETE FROM `sqlite_sequence` WHERE name = \'request\'');
  const requestStmt = db.prepare('INSERT INTO `request` (`id`, `debug`, `table`, `structure`) VALUES (?, ?, ?, ?)');
  REQUEST_ROWS.forEach((row, index) => {
    requestStmt.run(index + 1, 0, row.table, JSON.stringify(row.structure));
  });
}

/** 清空并重灌业务演示数据（测试隔离用） */
export function resetSqliteBusinessData(db: DatabaseSync): void {
  for (const table of BUSINESS_TABLES) {
    db.exec(`DELETE FROM \`${table}\``);
    db.exec(`DELETE FROM \`sqlite_sequence\` WHERE name = '${table}'`);
  }
  insertBusinessData(db);
}

/** 幂等建库：DDL 恒执行；模式见 SeedMode（缺省 always 与历史行为一致） */
export function seedSqliteDatabase(db: DatabaseSync, mode: SeedMode = 'always'): void {
  for (const statement of SQLITE_SCHEMA_STATEMENTS) {
    db.exec(statement);
  }
  if (mode === 'never') {
    return;
  }
  const hasBusinessData = BUSINESS_TABLES.some((table) => tableRowCount(db, table) > 0);
  if (!hasBusinessData) {
    insertBusinessData(db);
  }
  if (mode === 'always') {
    seedAccessAndRequest(db);
    return;
  }
  // auto：access 与 request 两表均为空时才写入
  if (tableRowCount(db, 'access') === 0 && tableRowCount(db, 'request') === 0) {
    seedAccessAndRequest(db);
  }
}
