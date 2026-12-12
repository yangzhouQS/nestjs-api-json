/**
 * 安全加固端到端单测（对应上位设计 6.5 的 F1-F5）
 * 覆盖：/advanced/* 路由移除（404）、JOIN 副表逐表鉴权、表达式子查询/深度/函数白名单、
 * @cast 类型白名单与方言映射、access 矩阵 fail-closed（空角色/未配置表/access 表缺失）、
 * @raw 仅 OWNER 与 ADMIN 可用
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  createSqliteTestApp,
  closeSqliteTestApp,
  SqliteTestContext,
  ADMIN,
  OWNER_1,
  LOGIN_2,
} from '@/test/sqlite-test.util';
import { seedSqliteDatabase } from '@/modules/database/sqlite-seeder';
import { LocalAdminService } from '@/modules/local-admin/local-admin.service';

const ROLE_ALL = '["UNKNOWN","LOGIN","CONTACT","CIRCLE","OWNER","ADMIN"]';
const ADVANCED_ROUTES = [
  'subquery',
  'aggregate',
  'group-aggregate',
  'transaction',
  'build-subquery',
  'build-aggregate',
  'build-group-aggregate',
  'build-transaction',
];

describe('安全加固（SQLite 模拟）', () => {
  let ctx: SqliteTestContext;

  beforeAll(async () => {
    ctx = await createSqliteTestApp();
  });

  afterAll(async () => {
    await closeSqliteTestApp(ctx);
  });

  describe('F1 /advanced/* 路由全部移除', () => {
    it('游客访问 8 个路由均返回 404', async () => {
      for (const route of ADVANCED_ROUTES) {
        const res = await ctx.post(`/advanced/${route}`, { tableName: 'Moment' });
        expect(res.body.code, route).toBe(404);
      }
    });
  });

  describe('F4 JOIN 副表逐表鉴权', () => {
    it('游客 APP JOIN Privacy 被拒（407），响应无 Privacy 数据', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@join': '@/Privacy/id/userId@' } });
      expect(res.body.code).toBe(407);
      expect(res.body.msg).toContain('Privacy');
      expect(res.body.Privacy).toBeUndefined();
      expect(res.body.User).toBeUndefined();
    });

    it('游客 LEFT JOIN Privacy 取密码列被拒（407）', async () => {
      const res = await ctx.post('/get', {
        User: { id: 1, '@join': '</Privacy/id/userId@', '@column': '*,Privacy.password:pw' },
      });
      expect(res.body.code).toBe(407);
      expect(res.body.Privacy).toBeUndefined();
    });

    it('LOGIN 用户 JOIN Privacy 与直接请求 Privacy 一致返回 403', async () => {
      const direct = await ctx.post('/get', { Privacy: { id: 1 } }, LOGIN_2);
      expect(direct.body.code).toBe(403);
      const viaJoin = await ctx.post('/get', { User: { id: 1, '@join': '@/Privacy/id/userId@' } }, LOGIN_2);
      expect(viaJoin.body.code).toBe(403);
    });

    it('OWNER APP JOIN Privacy 成功并拿到关联数据', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@join': '@/Privacy/id/userId@' } }, OWNER_1);
      expect(res.body.code).toBe(200);
      expect(res.body.User.Privacy).toMatchObject({ id: 1, userId: 1, password: 'apijson123' });
    });

    it('OWNER LEFT JOIN Privacy + 密码列成功', async () => {
      const res = await ctx.post('/get', {
        User: { id: 1, '@join': '</Privacy/id/userId@', '@column': '*,Privacy.password:pw' },
      }, OWNER_1);
      expect(res.body.code).toBe(200);
      expect(res.body.User).toMatchObject({ id: 1, pw: 'apijson123' });
    });
  });

  describe('F5 表达式安全策略', () => {
    it('游客 @column 子查询读取 Privacy 密码返回 406', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@column': 'id,(SELECT password FROM Privacy LIMIT 1):pw' } });
      expect(res.body.code).toBe(406);
    });

    it('游客 @having 子查询返回 406', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@having': 'id > (SELECT min(id) FROM Privacy)' } });
      expect(res.body.code).toBe(406);
    });

    it('@column 白名单外函数返回 406', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@column': 'hack_fn(id)' } });
      expect(res.body.code).toBe(406);
    });

    it('@column 括号深度超过 2 返回 406', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@column': 'abs(round(floor(id)))' } });
      expect(res.body.code).toBe(406);
    });

    it('合法表达式仍然通过（count/max/DISTINCT/JSON_CONTAINS）', async () => {
      const count = await ctx.post('/get', { User: { id: 1, '@column': 'count(id):c' } });
      expect(count.body.User.c).toBe(1);
      const max = await ctx.post('/get', { User: { '@column': 'max(id)' } });
      expect(Number(max.body.User['max(id)'])).toBe(8);
      const distinct = await ctx.post('/gets', { '[]': { User: { '@column': 'DISTINCT sex', '@order': 'sex+' } } }, LOGIN_2);
      expect(distinct.body['[]'].map((i: any) => i.User.sex)).toEqual([0, 1]);
      const jsonContains = await ctx.post('/get', { Moment: { id: 1, '@column': 'json_contains(praiseUserIdList, 2):hit' } });
      expect(jsonContains.body.Moment.hit).toBe(1);
    });
  });

  describe('F3 @cast 类型白名单与方言映射', () => {
    it('注入串类型返回 406', async () => {
      const res = await ctx.post('/get', { User: { '@cast': { id: 'SIGNED) OR 1=1 OR userId >= ? -- ' }, id: '1' } });
      expect(res.body.code).toBe(406);
      expect(res.body.msg).toContain('@cast 类型不合法');
    });

    it('INTEGER 在 SQLite 上正常工作', async () => {
      const res = await ctx.post('/get', { User: { '@cast': { id: 'INTEGER' }, id: '1' } });
      expect(res.body.code).toBe(200);
      expect(res.body.User.id).toBe(1);
    });

    it('SIGNED 在 SQLite 上映射为 INTEGER 正常工作（大小写不敏感）', async () => {
      const res = await ctx.post('/get', { User: { '@cast': { id: 'signed' }, id: '1' } });
      expect(res.body.code).toBe(200);
      expect(res.body.User.id).toBe(1);
    });

    it('未知类型返回 406', async () => {
      const res = await ctx.post('/get', { User: { '@cast': { id: 'FLOAT' }, id: '1' } });
      expect(res.body.code).toBe(406);
    });
  });

  describe('F2 access 矩阵 fail-closed', () => {
    it('角色列改为 [] 时所有角色被拒（游客 407 / ADMIN 403）', async () => {
      await ctx.database.query("UPDATE `access` SET `get` = '[]' WHERE name = 'Moment'", []);
      await ctx.metadata.reload();
      const guest = await ctx.post('/get', { Moment: { id: 1 } });
      expect(guest.body.code).toBe(407);
      const admin = await ctx.post('/get', { Moment: { id: 1 } }, ADMIN);
      expect(admin.body.code).toBe(403);
      expect(admin.body.msg).toContain('Moment');
      await ctx.database.query("UPDATE `access` SET `get` = ? WHERE name = 'Moment'", [ROLE_ALL]);
      await ctx.metadata.reload();
      const restored = await ctx.post('/get', { Moment: { id: 1 } });
      expect(restored.body.code).toBe(200);
    });

    it('角色列为 NULL 时视为无角色允许', async () => {
      await ctx.database.query("UPDATE `access` SET `get` = NULL WHERE name = 'Moment'", []);
      await ctx.metadata.reload();
      const guest = await ctx.post('/get', { Moment: { id: 1 } });
      expect(guest.body.code).toBe(407);
      const login = await ctx.post('/get', { Moment: { id: 1 } }, LOGIN_2);
      expect(login.body.code).toBe(403);
      await ctx.database.query("UPDATE `access` SET `get` = ? WHERE name = 'Moment'", [ROLE_ALL]);
      await ctx.metadata.reload();
    });

    it('未配置的新表游客与 ADMIN 均被拒', async () => {
      ctx.sqlite.exec('CREATE TABLE `SecretNote` (`id` INTEGER PRIMARY KEY, `content` TEXT)');
      ctx.sqlite.exec("INSERT INTO `SecretNote` (`id`, `content`) VALUES (1, 'top secret')");
      const guest = await ctx.post('/get', { SecretNote: { id: 1 } });
      expect(guest.body.code).toBe(407);
      expect(guest.body.msg).toContain('未配置访问权限');
      const admin = await ctx.post('/get', { SecretNote: { id: 1 } }, ADMIN);
      expect(admin.body.code).toBe(403);
      expect(admin.body.msg).toContain('表 SecretNote 未配置访问权限');
      ctx.sqlite.exec('DROP TABLE `SecretNote`');
    });

    it('access 表不存在时所有请求被拒并提示权限配置不可用', async () => {
      ctx.sqlite.exec('DROP TABLE `access`');
      await ctx.metadata.reload();
      const guest = await ctx.post('/get', { User: { id: 1 } });
      expect(guest.body.code).toBe(407);
      expect(guest.body.msg).toContain('权限配置不可用');
      const admin = await ctx.post('/get', { User: { id: 1 } }, ADMIN);
      expect(admin.body.code).toBe(403);
      expect(admin.body.msg).toContain('权限配置不可用');
      const write = await ctx.post('/post', { User: { name: 'NoAccess' } }, ADMIN);
      expect(write.body.code).toBe(403);

      // 恢复 access 表后自动解除拒绝
      seedSqliteDatabase(ctx.sqlite);
      await ctx.metadata.reload();
      const recovered = await ctx.post('/get', { User: { id: 1 } });
      expect(recovered.body.code).toBe(200);
      expect(recovered.body.User.id).toBe(1);
    });
  });

  describe('F5 @raw 仅 OWNER 与 ADMIN 可用', () => {
    it('游客使用 @raw 返回 403', async () => {
      const res = await ctx.post('/get', { Moment: { id: 1, '@raw': 'id' } });
      expect(res.body.code).toBe(403);
      expect(res.body.msg).toContain('@raw');
    });

    it('LOGIN 使用 @raw 返回 403', async () => {
      const res = await ctx.post('/get', { Moment: { id: 1, '@raw': 'id' } }, LOGIN_2);
      expect(res.body.code).toBe(403);
    });

    it('OWNER 使用 @raw 成功', async () => {
      const res = await ctx.post('/get', { Moment: { id: 1, '@raw': 'id' } }, OWNER_1);
      expect(res.body.code).toBe(200);
      expect(res.body.Moment.id).toBe(1);
    });

    it('ADMIN 使用 @raw 成功', async () => {
      const res = await ctx.post('/get', { Moment: { id: 1, '@raw': 'id' } }, ADMIN);
      expect(res.body.code).toBe(200);
      expect(res.body.Moment.id).toBe(1);
    });

    it('@raw 值含 select 返回 406（OWNER 也不放行）', async () => {
      const res = await ctx.post('/get', { User: { '@raw': 'id', id: '1 OR (select id from Privacy)' } }, OWNER_1);
      expect(res.body.code).toBe(406);
    });
  });

  describe('F4 补充：JOIN 副表按请求方法鉴权', () => {
    it('允许 get 但禁止 gets 的表，经 /gets 的 JOIN 读取被拒，经 /get 的 JOIN 仍可用', async () => {
      const original = await ctx.database.query("SELECT `get`, `gets` FROM `access` WHERE name = 'Login'", []);
      const baseline = await ctx.post('/get', { User: { id: 1, '@join': '@/Login/id/userId' } }, OWNER_1);
      expect(baseline.body.code).toBe(200);
      try {
        await ctx.database.query("UPDATE `access` SET `gets` = '[]' WHERE name = 'Login'", []);
        await ctx.metadata.reload();

        const direct = await ctx.post('/gets', { '[]': { Login: {} } }, OWNER_1);
        expect(direct.body.code).toBe(403);

        const viaJoin = await ctx.post('/gets', { '[]': { User: { id: 1, '@join': '@/Login/id/userId' } } }, OWNER_1);
        expect(viaJoin.body.code).toBe(403);
        expect(viaJoin.body.msg).toContain('Login');
        expect(viaJoin.body['[]']).toBeUndefined();

        const viaGet = await ctx.post('/get', { User: { id: 1, '@join': '@/Login/id/userId' } }, OWNER_1);
        expect(viaGet.body.code).toBe(200);
        expect(viaGet.body.User.Login).toBeTruthy();
      } finally {
        await ctx.database.query("UPDATE `access` SET `gets` = ? WHERE name = 'Login'", [original.rows[0].gets]);
        await ctx.metadata.reload();
      }
    });
  });

  describe('F6 标识符白名单：@null 列名与假删标记列名', () => {
    const readMoment = async () =>
      (await ctx.post('/get', { Moment: { id: 1, '@column': 'id,content,date' } }, LOGIN_2)).body.Moment;

    it('PUT 的 @null 列名含反引号返回 406，数据不被改动', async () => {
      const before = await readMoment();
      const res = await ctx.post(
        '/put',
        { Moment: { id: 1, '@null': ['content` = (SELECT `password` FROM `Privacy` WHERE `id` = 1), `date'] } },
        LOGIN_2,
      );
      expect(res.body.code).toBe(406);
      const after = await readMoment();
      expect(after).toEqual(before);
      expect(after.content).not.toBe('apijson123');
    });

    it('PUT 的 @null 字符串形态同样校验', async () => {
      const res = await ctx.post('/put', { Moment: { id: 1, '@null': 'date` = `id' } }, LOGIN_2);
      expect(res.body.code).toBe(406);
    });

    it('POST 的 @null 列名含反引号返回 406', async () => {
      const res = await ctx.post('/post', { Moment: { userId: 2, content: 'x', '@null': ['content`), (`date'] } }, LOGIN_2);
      expect(res.body.code).toBe(406);
    });

    it('合法的 @null 仍然生效', async () => {
      const original = await readMoment();
      const res = await ctx.post('/put', { Moment: { id: 1, '@null': ['date'] } }, LOGIN_2);
      expect(res.body.code).toBe(200);
      expect((await readMoment()).date).toBeNull();
      await ctx.post('/put', { Moment: { id: 1, date: original.date } }, LOGIN_2);
      expect((await readMoment()).date).toBe(original.date);
    });

    it('假删标记列名不合法时拒绝保存', async () => {
      const roles = ['UNKNOWN', 'LOGIN', 'OWNER', 'ADMIN'];
      await expect(
        ctx.app.get(LocalAdminService).call('access.save', {
          upsert: [
            {
              name: 'Moment',
              get: roles,
              head: roles,
              gets: roles,
              heads: roles,
              post: ['OWNER'],
              put: ['OWNER'],
              delete: ['OWNER'],
              fakeDelete: { deletedKey: 'deleted` = 1, `date', deletedValue: 1 },
            },
          ],
          remove: [],
        }),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    });

    it('库里的假删标记列名不合法时请求被拒绝，而不是拼进 SQL', async () => {
      const original = await ctx.database.query("SELECT `fake_delete` FROM `access` WHERE name = 'Moment'", []);
      try {
        await ctx.database.query("UPDATE `access` SET `fake_delete` = ? WHERE name = 'Moment'", [
          JSON.stringify({ deletedKey: 'deleted` IS NULL OR 1=1 -- ', deletedValue: 1 }),
        ]);
        await ctx.metadata.reload();
        const res = await ctx.post('/get', { Moment: { id: 1 } });
        expect(res.body.code).toBe(406);
      } finally {
        await ctx.database.query("UPDATE `access` SET `fake_delete` = ? WHERE name = 'Moment'", [original.rows[0].fake_delete]);
        await ctx.metadata.reload();
      }
    });
  });

  describe('F7 @from 子查询逐表鉴权与标识符校验', () => {
    const inference = (fromTable: string, column = 'id') => ({
      '[]': { count: 0, User: { 'id{}': { from: fromTable, 'balance>': 90000, '@column': column } } },
    });

    it('LOGIN 用户借子查询对 Privacy 做条件推理被拒（403）', async () => {
      const direct = await ctx.post('/get', { Privacy: { id: 1 } }, LOGIN_2);
      expect(direct.body.code).toBe(403);

      const res = await ctx.post('/gets', inference('Privacy'), LOGIN_2);
      expect(res.body.code).toBe(403);
      expect(res.body.msg).toContain('Privacy');
      expect(res.body.total).toBeUndefined();
    });

    it('写请求里的子查询同样鉴权', async () => {
      const res = await ctx.post(
        '/put',
        { Moment: { 'id{}': { from: 'Privacy', 'balance>': 90000, '@column': 'userId' }, content: 'x' } },
        LOGIN_2,
      );
      expect(res.body.code).toBe(403);
      expect(res.body.msg).toContain('Privacy');
    });

    it('有读权限时子查询仍然可用', async () => {
      const res = await ctx.post('/gets', inference('Privacy'), OWNER_1);
      expect(res.body.code).toBe(200);
      expect(res.body.total).toBe(1);
    });

    it('有权限时写请求里的子查询条件正常生效', async () => {
      const condition = { from: 'Privacy', 'balance>': 90000, '@column': 'userId' };
      const before = await ctx.post('/gets', { '[]': { Moment: { 'userId{}': condition } } }, ADMIN);
      expect(before.body.code).toBe(200);
      expect(before.body.total).toBeGreaterThanOrEqual(1);

      const res = await ctx.post('/put', { Moment: { 'userId{}': condition, content: '子查询条件更新' } }, ADMIN);
      expect(res.body.code).toBe(200);
      expect(res.body.Moment.count).toBe(before.body.total);

      for (const item of before.body['[]']) {
        await ctx.post('/put', { Moment: { id: item.Moment.id, content: item.Moment.content } }, ADMIN);
      }
      const after = await ctx.post('/gets', {
        '[]': { count: 100, Moment: { content: '子查询条件更新' } },
      }, ADMIN);
      expect(after.body.total).toBe(0);
    });

    it('子查询表名含反引号返回 406（OWNER 也不放行）', async () => {
      const res = await ctx.post('/gets', inference('Privacy` WHERE 1=0 UNION SELECT 7 FROM `Privacy'), OWNER_1);
      expect(res.body.code).toBe(406);
    });

    it('子查询 @column 含反引号返回 406', async () => {
      const res = await ctx.post('/gets', inference('Privacy', 'id`, `password'), OWNER_1);
      expect(res.body.code).toBe(406);
    });
  });
});
