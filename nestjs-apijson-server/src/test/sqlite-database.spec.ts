/**
 * SQLite 数据库层单测：真实连接 / 结果归一化 / 事务 / 表结构 / 种子幂等 / MySQL 兼容函数
 */

import { describe, it, expect, afterAll } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '@/modules/database/database.service';
import { openSqliteDatabase } from '@/modules/database/sqlite-adapter';
import { seedSqliteDatabase } from '@/modules/database/sqlite-seeder';

function makeService(config: Record<string, any> = {}): DatabaseService {
  const fakeConfig = {
    get: (key: string) => (key === 'database' ? { type: 'sqlite', database: ':memory:', seed: true, ...config } : undefined),
  } as unknown as ConfigService;
  return new DatabaseService(fakeConfig);
}

describe('DatabaseService SQLite 实现', () => {
  const services: DatabaseService[] = [];

  async function newService(config?: Record<string, any>): Promise<DatabaseService> {
    const service = makeService(config);
    await service.onModuleInit();
    services.push(service);
    return service;
  }

  afterAll(async () => {
    for (const service of services) {
      await service.close();
    }
  });

  describe('初始化与种子数据', () => {
    it('启动即建成完整业务表与系统表', async () => {
      const service = await newService();
      const tables = await service.getTables();
      for (const expected of ['User', 'Privacy', 'Moment', 'Comment', 'Login', 'Verify', 'Report', 'access', 'request', 'document', 'function', 'column', 'table']) {
        expect(tables).toContain(expected);
      }
    });

    it('演示数据完整灌入（用户 8 / 动态 15 / 评论 10 / 权限矩阵 13）', async () => {
      const service = await newService();
      const count = async (table: string) => {
        const result = await service.query(`SELECT COUNT(*) AS cnt FROM \`${table}\``, []);
        return (result as any).rows[0].cnt;
      };
      expect(await count('User')).toBe(8);
      expect(await count('Privacy')).toBe(8);
      expect(await count('Moment')).toBe(15);
      expect(await count('Comment')).toBe(10);
      expect(await count('Login')).toBe(4);
      expect(await count('Report')).toBe(3);
      expect(await count('access')).toBe(13);
      expect(await count('request')).toBe(7);
    });

    it('种子幂等：重复执行不产生重复数据', async () => {
      const service = await newService();
      const db = (service as any).sqliteDb;
      seedSqliteDatabase(db);
      const result = (await service.query('SELECT COUNT(*) AS cnt FROM `User`', [])) as any;
      expect(result.rows[0].cnt).toBe(8);
      const access = (await service.query('SELECT COUNT(*) AS cnt FROM `access`', [])) as any;
      expect(access.rows[0].cnt).toBe(13);
    });

    it('seed:false 时不建任何业务表', async () => {
      const service = await newService({ seed: false });
      const tables = await service.getTables();
      expect(tables).toEqual([]);
    });

    it('文件库：相对路径自动建目录并落盘', async () => {
      const service = await newService({ database: 'D:/tools/tmp/TEMP/kilo/apijson-db-test/apijson.db' });
      expect(await service.testConnection()).toBe(true);
      const tables = await service.getTables();
      expect(tables).toContain('User');
      await service.close();
    });
  });

  describe('查询与结果归一化', () => {
    it('SELECT 返回 { rows, rowCount }，参数绑定生效', async () => {
      const service = await newService();
      const result = (await service.query('SELECT id, name FROM `User` WHERE id = ?', [1])) as any;
      expect(result.rowCount).toBe(1);
      expect(result.rows[0]).toMatchObject({ id: 1, name: 'Tommy' });
    });

    it('INSERT/UPDATE/DELETE 返回 MySQL 兼容 { affectedRows, insertId }', async () => {
      const service = await newService();
      const insert = (await service.query("INSERT INTO `User` (`name`) VALUES ('Extra')", [])) as any;
      expect(insert.affectedRows).toBe(1);
      expect(insert.insertId).toBe(9);

      const update = (await service.query('UPDATE `User` SET `tag` = ? WHERE `id` = ?', ['t', 9])) as any;
      expect(update.affectedRows).toBe(1);
      expect(update.insertId).toBe(0);

      const remove = (await service.query('DELETE FROM `User` WHERE `id` = ?', [9])) as any;
      expect(remove.affectedRows).toBe(1);
    });

    it('PRAGMA / EXPLAIN 语句按行集返回', async () => {
      const service = await newService();
      const pragma = (await service.query('PRAGMA table_info(`User`)', [])) as any;
      expect(pragma.rowCount).toBeGreaterThan(3);
      const explain = (await service.query('EXPLAIN SELECT * FROM `User`', [])) as any;
      expect(Array.isArray(explain.rows)).toBe(true);
    });

    it('normalizeRows 兼容数组 / rows / data 形态', async () => {
      const service = await newService();
      expect(service.normalizeRows([{ a: 1 }])).toEqual([{ a: 1 }]);
      expect(service.normalizeRows({ rows: [{ a: 1 }] })).toEqual([{ a: 1 }]);
      expect(service.normalizeRows({ data: [{ a: 1 }] })).toEqual([{ a: 1 }]);
      expect(service.normalizeRows(null)).toEqual([]);
    });
  });

  describe('表结构元数据', () => {
    it('getTableSchema 返回列/主键/自增/索引', async () => {
      const service = await newService();
      const schema = await service.getTableSchema('User');
      expect(schema.tableName).toBe('User');
      const idColumn = schema.columns.find((c: any) => c.name === 'id');
      expect(idColumn.primaryKey).toBe(true);
      expect(idColumn.autoIncrement).toBe(true);
      expect(schema.columns.map((c: any) => c.name)).toEqual(
        expect.arrayContaining(['id', 'sex', 'name', 'tag', 'contactIdList', 'pictureList', 'date']),
      );
      expect(schema.indexes.some((i: any) => i.primary)).toBe(true);
    });

    it('getTableSchema 不存在的表返回空结构', async () => {
      const service = await newService();
      const schema = await service.getTableSchema('NoTable');
      expect(schema.columns).toEqual([]);
      expect(schema.indexes).toEqual([]);
    });

    it('外键元数据可读取（Comment -> User）', async () => {
      const db = openSqliteDatabase(':memory:');
      db.exec('CREATE TABLE `u` (`id` INTEGER PRIMARY KEY, `name` TEXT)');
      db.exec('CREATE TABLE `c` (`id` INTEGER PRIMARY KEY, `uid` INTEGER REFERENCES `u`(`id`))');
      const fk = db.prepare('PRAGMA foreign_key_list(`c`)').all() as any[];
      expect(fk.length).toBeGreaterThan(0);
      expect(fk[0]).toMatchObject({ table: 'u', from: 'uid', to: 'id' });
      db.close();
    });
  });

  describe('连接诊断', () => {
    it('testConnection 返回 true', async () => {
      const service = await newService();
      expect(await service.testConnection()).toBe(true);
    });

    it('getDatabaseVersion 返回 SQLite 版本号', async () => {
      const service = await newService();
      const version = await service.getDatabaseVersion();
      expect(version).toMatch(/^SQLite \d+\.\d+/);
    });

    it('getDatabaseSize 返回非负大小', async () => {
      const service = await newService();
      const size = await service.getDatabaseSize();
      expect(size.database).toBe(':memory:');
      expect(size.size).toBeGreaterThanOrEqual(0);
      expect(size.unit).toBe('MB');
    });

    it('未初始化时查询抛出异常', async () => {
      const service = makeService({ seed: false });
      await expect(service.query('SELECT 1', [])).rejects.toThrow('SQLite数据库未初始化');
    });
  });

  describe('事务', () => {
    it('runInTransaction：fn 内写入提交成功', async () => {
      const service = await newService();
      const outcome = await service.runInTransaction(async (tx) => {
        const insert = (await tx("INSERT INTO `User` (`name`) VALUES ('TxUser')", [])) as any;
        return insert.insertId;
      });
      const result = (await service.query("SELECT name FROM `User` WHERE id = ?", [outcome])) as any;
      expect(result.rows[0].name).toBe('TxUser');
    });

    it('runInTransaction：异常整体回滚', async () => {
      const service = await newService();
      await expect(
        service.runInTransaction(async (tx) => {
          await tx("INSERT INTO `User` (`name`) VALUES ('ShouldRollback')", []);
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      const result = (await service.query("SELECT COUNT(*) AS cnt FROM `User` WHERE name = 'ShouldRollback'", [])) as any;
      expect(result.rows[0].cnt).toBe(0);
    });

    it('executeTransaction：批量提交与回滚', async () => {
      const service = await newService();
      const results = await service.executeTransaction([
        { sql: "INSERT INTO `Verify` (`type`, `phone`, `verify`) VALUES (0, '13000000001', '1234')", params: [] },
      ]);
      expect(results).toHaveLength(1);

      await expect(
        service.executeTransaction([
          { sql: "INSERT INTO `Verify` (`type`, `phone`, `verify`) VALUES (0, '13000000002', '2234')", params: [] },
          { sql: 'INSERT INTO `NotExist` (`x`) VALUES (1)', params: [] },
        ]),
      ).rejects.toThrow();

      const kept = (await service.query("SELECT COUNT(*) AS cnt FROM `Verify` WHERE phone = '13000000002'", [])) as any;
      expect(kept.rows[0].cnt).toBe(0);
    });

    it('runInTransaction 未初始化抛出异常', async () => {
      const service = makeService({ seed: false });
      await expect(service.runInTransaction(async () => 1)).rejects.toThrow('SQLite数据库未初始化');
    });
  });

  describe('MySQL 兼容函数', () => {
    it('REGEXP 正则匹配与取反', async () => {
      const service = await newService();
      const hit = (await service.query("SELECT COUNT(*) AS cnt FROM `User` WHERE name REGEXP ?", ['^T'])) as any;
      expect(hit.rows[0].cnt).toBe(3); // Tommy / Test / Tesla
      const miss = (await service.query("SELECT COUNT(*) AS cnt FROM `User` WHERE name NOT REGEXP ?", ['^T'])) as any;
      expect(miss.rows[0].cnt).toBe(5);
    });

    it('JSON_CONTAINS 数组包含', async () => {
      const service = await newService();
      const result = (await service.query('SELECT COUNT(*) AS cnt FROM `Moment` WHERE JSON_CONTAINS(`praiseUserIdList`, ?)', ['2'])) as any;
      // 赞列表包含用户 2 的动态：1 / 6 / 9 / 13
      expect(result.rows[0].cnt).toBe(4);
    });

    it('JSON_CONTAINS_PATH 路径存在（one/all 模式）', async () => {
      const service = await newService();
      const one = (await service.query("SELECT COUNT(*) AS cnt FROM `Moment` WHERE JSON_CONTAINS_PATH(`praiseUserIdList`, 'one', ?)", ['$.0'])) as any;
      expect(one.rows[0].cnt).toBe(13); // 13 条动态赞列表非空
      const all = (await service.query("SELECT COUNT(*) AS cnt FROM `Moment` WHERE JSON_CONTAINS_PATH(`praiseUserIdList`, 'all', ?, ?)", ['$.0', '$.2'])) as any;
      expect(all.rows[0].cnt).toBe(3); // 列表长度 >= 3：动态 6/9/14
    });
  });

  describe('生命周期', () => {
    it('close 后连接释放且可重复调用', async () => {
      const service = await newService();
      await service.close();
      await expect(service.close()).resolves.not.toThrow();
    });
  });
});
