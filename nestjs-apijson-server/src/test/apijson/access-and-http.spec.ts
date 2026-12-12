/**
 * 权限矩阵与 HTTP 端点单测
 * 覆盖：access 表逐表逐方法权限（407/403）、@role 声明校验、OWNER 行级过滤、
 * 系统表权限收紧、GET 查询参数简写、全部 8 个官方端点、健康检查、
 * 请求体校验错误格式、advanced 路由已移除（404）
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  createSqliteTestApp,
  closeSqliteTestApp,
  SqliteTestContext,
  ADMIN,
  OWNER_1,
  OWNER_2,
  LOGIN_2,
} from '@/test/sqlite-test.util';
import request from 'supertest';

describe('权限矩阵与 HTTP 端点（SQLite 模拟）', () => {
  let ctx: SqliteTestContext;

  beforeAll(async () => {
    ctx = await createSqliteTestApp();
  });

  afterAll(async () => {
    await closeSqliteTestApp(ctx);
  });

  describe('access 权限矩阵', () => {
    it('游客访问 LOGIN+ 列表接口返回 407', async () => {
      const res = await ctx.post('/gets', { '[]': { Moment: {} } });
      expect(res.body.code).toBe(407);
      expect(res.body.msg).toContain('游客');
    });

    it('LOGIN 访问 OWNER 表返回 403', async () => {
      const res = await ctx.post('/get', { Privacy: { id: 1 } }, LOGIN_2);
      expect(res.body.code).toBe(403);
    });

    it('OWNER 访问 Privacy 放行', async () => {
      const res = await ctx.post('/get', { Privacy: { id: 1 } }, OWNER_1);
      expect(res.body.code).toBe(200);
      expect(res.body.Privacy).toMatchObject({ id: 1, userId: 1, phone: '13000082001' });
    });

    it('Verify 表仅 ADMIN 可读', async () => {
      const denied = await ctx.post('/get', { Verify: { id: 1 } }, LOGIN_2);
      expect(denied.body.code).toBe(403);
      const allowed = await ctx.post('/get', { Verify: { id: 1 } }, ADMIN);
      expect(allowed.body.code).toBe(200);
    });

    it('系统表 access 读需 LOGIN、写需 ADMIN', async () => {
      const read = await ctx.post('/get', { access: { id: 1 } }, LOGIN_2);
      expect(read.body.code).toBe(200);
      expect(read.body.access).toMatchObject({ id: 1, name: 'User' });
      const write = await ctx.post('/post', { access: { name: 'Hack' } }, LOGIN_2);
      expect(write.body.code).toBe(403);
    });

    it('游客读取公开表 GET 放行、GETS 拒绝', async () => {
      const single = await ctx.post('/get', { User: { id: 1 } });
      expect(single.body.code).toBe(200);
      const list = await ctx.post('/gets', { '[]': { User: {} } });
      expect(list.body.code).toBe(407);
    });
  });

  describe('@role 声明校验', () => {
    it('ADMIN 声明 @role ADMIN 放行', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@role': 'ADMIN' } }, ADMIN);
      expect(res.body.code).toBe(200);
    });

    it('LOGIN 声明 @role OWNER 拒绝（403）', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@role': 'OWNER' } }, LOGIN_2);
      expect(res.body.code).toBe(403);
    });

    it('游客声明 @role LOGIN 拒绝（407）', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@role': 'LOGIN' } });
      expect(res.body.code).toBe(407);
    });

    it('非法 @role 值返回 406', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@role': 'SUPERROOT' } }, ADMIN);
      expect(res.body.code).toBe(406);
    });
  });

  describe('OWNER 行级过滤', () => {
    it('@role OWNER 自动注入 userId = visitor.id', async () => {
      const res = await ctx.post('/gets', { '[]': { Moment: { '@role': 'OWNER' } } }, OWNER_2);
      expect(res.body.code).toBe(200);
      expect(res.body.total).toBe(4); // 用户 2 的动态：2/5/10/11
      expect(res.body['[]'].every((i: any) => i.Moment.userId === 2)).toBe(true);
    });

    it('显式 userId 条件时不重复注入', async () => {
      const res = await ctx.post('/gets', { '[]': { Moment: { '@role': 'OWNER', userId: 2 } } }, OWNER_2);
      expect(res.body.code).toBe(200);
      expect(res.body.total).toBe(4);
    });

    it('没有 userId 列的表声明 @role OWNER 不注入也不报错（200）', async () => {
      // 回归：User 表没有 userId 列，之前会拼出 userId = ? 导致 500 no such column
      const res = await ctx.post('/get', { User: { '@role': 'OWNER', id: 1 } }, OWNER_1);
      expect(res.body.code).toBe(200);
      expect(res.body.User.id).toBe(1);
    });

    it('OWNER 写操作同样受行级过滤', async () => {
      // 用户 1(OWNER) 更新用户 2 的动态：userId 过滤导致 0 行
      const res = await ctx.post('/put', { Moment: { id: 2, '@role': 'OWNER', content: 'hijack' } }, OWNER_1);
      expect(res.body.code).toBe(200);
      expect(res.body.Moment.count).toBe(0);
      const row = (await ctx.database.query('SELECT content FROM `Moment` WHERE id = 2')) as any;
      expect(row.rows[0].content).toBe('学习 APIJSON 中');
    });
  });

  describe('GET 查询参数简写', () => {
    it('GET /get?table=User&id=1', async () => {
      const res = await ctx.get('/get', { table: 'User', id: 1 });
      expect(res.status).toBe(200);
      expect(res.body.code).toBe(200);
      expect(res.body.User.name).toBe('Tommy');
    });

    it('GET /get?table=User&column=id,name&where={"sex":1}', async () => {
      const res = await ctx.get('/get', { table: 'User', column: 'id,name', where: JSON.stringify({ sex: 1 }) });
      expect(res.body.code).toBe(200);
      expect(res.body.User).toEqual({ id: 1, name: 'Tommy' });
    });

    it('GET /get 缺少 table 返回 400', async () => {
      const res = await ctx.get('/get', { id: 1 });
      expect(res.body.code).toBe(400);
    });

    it('GET /gets?table=Moment&count=2&page=1&order=id-', async () => {
      const res = await ctx.get('/gets', { table: 'Moment', count: 2, page: 1, order: 'id-' }, LOGIN_2);
      expect(res.body.code).toBe(200);
      expect(res.body['[]'].map((i: any) => i.Moment.id)).toEqual([13, 12]);
      expect(res.body.total).toBe(15);
    });

    it('GET /gets 未登录返回 407', async () => {
      const res = await ctx.get('/gets', { table: 'Moment' });
      expect(res.body.code).toBe(407);
    });
  });

  describe('全部官方端点连通性', () => {
    const endpoints = ['/get', '/gets', '/head', '/heads', '/post', '/put', '/delete', '/crud'];

    it('8 个 POST 端点均可达且返回官方格式', async () => {
      for (const endpoint of endpoints) {
        const res = await request(ctx.app.getHttpServer())
          .post(endpoint)
          .set('Authorization', `Bearer ${ctx.token(ADMIN)}`)
          .send({});
        expect(res.status).toBe(200);
        expect(res.body.code).toBe(200);
        expect(res.body.msg).toBe('success');
      }
    });

    it('GET /health 健康检查', async () => {
      const res = await request(ctx.app.getHttpServer()).get('/health');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
    });

    it('数组请求体返回 400', async () => {
      const res = await request(ctx.app.getHttpServer()).post('/get').send([1, 2, 3]);
      expect(res.body.code).toBe(400);
      expect(res.body.msg).toContain('JSON 对象');
    });

    it('未知表查询被拒绝（fail-closed，游客 407）', async () => {
      const res = await ctx.post('/get', { Ghost: { id: 1 } });
      expect(res.body.code).toBe(407);
      expect(res.body.msg).toContain('未配置访问权限');
    });
  });

  describe('advanced 路由已移除', () => {
    it('POST /advanced/aggregate 返回 404', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/advanced/aggregate')
        .send({ tableName: 'Moment', aggregateFunction: 'COUNT', column: 'id' });
      expect(res.body.code).toBe(404);
    });

    it('POST /advanced/subquery 返回 404', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/advanced/subquery')
        .send({ subqueries: [{ alias: 'u', tableName: 'User', where: { id: 1 } }] });
      expect(res.body.code).toBe(404);
    });

    it('POST /advanced/transaction 返回 404', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/advanced/transaction')
        .send({
          queries: [
            { tableName: 'User', operation: 'INSERT', data: { name: 'AdvancedTx' } },
          ],
        });
      expect(res.body.code).toBe(404);
    });

    it('POST /advanced/build-aggregate 返回 404', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/advanced/build-aggregate')
        .send({ tableName: 'Moment', aggregateFunction: 'SUM', column: 'userId' });
      expect(res.body.code).toBe(404);
    });
  });

  describe('权限矩阵热更新', () => {
    it('修改 access 表后 reload 生效', async () => {
      await ctx.database.query("UPDATE `access` SET `get` = '[\"ADMIN\"]' WHERE name = 'User'", []);
      await ctx.metadata.reload();
      const denied = await ctx.post('/get', { User: { id: 1 } }, LOGIN_2);
      expect(denied.body.code).toBe(403);
      await ctx.database.query(
        "UPDATE `access` SET `get` = '[\"UNKNOWN\",\"LOGIN\",\"CONTACT\",\"CIRCLE\",\"OWNER\",\"ADMIN\"]' WHERE name = 'User'",
        [],
      );
      await ctx.metadata.reload();
      const allowed = await ctx.post('/get', { User: { id: 1 } });
      expect(allowed.body.code).toBe(200);
    });
  });
});
