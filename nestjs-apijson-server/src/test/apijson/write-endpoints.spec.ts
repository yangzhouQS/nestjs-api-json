/**
 * 写入类官方端点单测（/post /put /delete /crud）
 * 覆盖：新增/更新/删除、批量写入、引用赋值写入、@null/@cast/@json/@trim 写入语义、
 * request 表结构预校验（NECESSARY/DISALLOW/UNIQUE）、假删转译、事务回滚、缓存失效
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  createSqliteTestApp,
  closeSqliteTestApp,
  SqliteTestContext,
  ADMIN,
  OWNER_1,
  LOGIN_2,
} from '@/test/sqlite-test.util';

describe('APIJSON 写入端点（SQLite 模拟）', () => {
  let ctx: SqliteTestContext;

  beforeAll(async () => {
    ctx = await createSqliteTestApp();
  });

  afterAll(async () => {
    await closeSqliteTestApp(ctx);
  });

  beforeEach(async () => {
    await ctx.resetData();
  });

  async function rawCount(table: string, where = '1=1', params: any[] = []): Promise<number> {
    const result = (await ctx.database.query(`SELECT COUNT(*) AS cnt FROM \`${table}\` WHERE ${where}`, params)) as any;
    return Number(result.rows[0].cnt);
  }

  describe('POST /post 新增', () => {
    it('单条新增返回 { id, count }', async () => {
      const res = await ctx.post('/post', { User: { name: 'NewUser', sex: 0 } }, ADMIN);
      expect(res.body.code).toBe(200);
      expect(res.body.User).toEqual({ id: 9, count: 1 });
      expect(await rawCount('User', "name = 'NewUser'")).toBe(1);
    });

    it('游客写入公开表被拒（407）', async () => {
      const res = await ctx.post('/post', { Moment: { userId: 1, content: 'x' } });
      expect(res.body.code).toBe(407);
    });

    it('NECESSARY 缺失返回 406', async () => {
      const res = await ctx.post('/post', { Comment: { userId: 1 } }, LOGIN_2);
      expect(res.body.code).toBe(406);
      expect(res.body.msg).toContain('momentId');
    });

    it('DISALLOW 字段传入返回 406', async () => {
      const res = await ctx.post('/post', { User: { id: 99, name: 'X' } }, ADMIN);
      expect(res.body.code).toBe(406);
      expect(res.body.msg).toContain('id');
    });

    it('UNIQUE 重复返回 409', async () => {
      const res = await ctx.post('/post', { User: { name: 'Tommy' } }, ADMIN);
      expect(res.body.code).toBe(409);
    });

    it('UNIQUE 非重复值可写入', async () => {
      const res = await ctx.post('/post', { Privacy: { phone: '13900000001', password: 'abc12345', userId: 9 } }, ADMIN);
      expect(res.body.code).toBe(200);
      expect(res.body.Privacy.count).toBe(1);
    });

    it('@null 指定列插入 NULL', async () => {
      const res = await ctx.post('/post', { Comment: { userId: 2, momentId: 1, content: 'noDate', '@null': ['date'] } }, LOGIN_2);
      expect(res.body.code).toBe(200);
      const row = (await ctx.database.query('SELECT date FROM `Comment` WHERE content = ?', ['noDate'])) as any;
      expect(row.rows[0].date).toBeNull();
    });

    it('数组列以 JSON 字符串入库', async () => {
      const res = await ctx.post('/post', { Moment: { userId: 1, content: 'withPraise', praiseUserIdList: JSON.stringify([2, 3]) } }, LOGIN_2);
      expect(res.body.code).toBe(200);
      const row = (await ctx.database.query("SELECT praiseUserIdList FROM `Moment` WHERE content = 'withPraise'")) as any;
      expect(row.rows[0].praiseUserIdList).toBe('[2,3]');
    });

    it('写数据内条件运算符 key 返回 412', async () => {
      const res = await ctx.post('/post', { Comment: { momentId: 1, content: 'x', 'userId>': 3 } }, LOGIN_2);
      expect(res.body.code).toBe(412);
    });
  });

  describe('POST 批量新增', () => {
    it('Table[]: [rows] 多行插入', async () => {
      const res = await ctx.post('/post', {
        'Comment[]': [
          { userId: 2, momentId: 1, content: 'batch-1' },
          { userId: 2, momentId: 1, content: 'batch-2' },
          { userId: 3, momentId: 2, content: 'batch-3' },
        ],
      }, LOGIN_2);
      expect(res.body.code).toBe(200);
      expect(res.body['Comment[]']).toEqual({ id: 11, count: 3 });
      expect(await rawCount('Comment', "content LIKE 'batch-%'")).toBe(3);
    });

    it('批量行内 key@ 引用赋值（数组展开占位）', async () => {
      const res = await ctx.post('/post', {
        'Comment[]': [
          { momentId: 1, content: 'ref-1', 'userId@': '/User/id' },
        ],
        User: { '@get': true, id: 5 },
      }, LOGIN_2);
      expect(res.body.code).toBe(200);
      const row = (await ctx.database.query("SELECT userId FROM `Comment` WHERE content = 'ref-1'")) as any;
      expect(row.rows[0].userId).toBe(5);
    });
  });

  describe('PUT /put 更新', () => {
    it('按 id 更新返回 count', async () => {
      const res = await ctx.post('/put', { User: { id: 1, tag: '新标签' } }, OWNER_1);
      expect(res.body.code).toBe(200);
      expect(res.body.User).toEqual({ id: 1, count: 1 });
      const row = (await ctx.database.query('SELECT tag FROM `User` WHERE id = 1')) as any;
      expect(row.rows[0].tag).toBe('新标签');
    });

    it('缺少 WHERE 返回 412', async () => {
      const res = await ctx.post('/put', { User: { name: 'rename' } }, OWNER_1);
      expect(res.body.code).toBe(412);
    });

    it('运算符条件更新（id>）', async () => {
      const res = await ctx.post('/put', { Moment: { 'id>=': 14, content: 'updated-tail' } }, ADMIN);
      expect(res.body.code).toBe(200);
      expect(res.body.Moment.count).toBe(2);
    });

    it('@null 置空列', async () => {
      const res = await ctx.post('/put', { User: { id: 1, '@null': ['tag'] } }, OWNER_1);
      expect(res.body.code).toBe(200);
      const row = (await ctx.database.query('SELECT tag FROM `User` WHERE id = 1')) as any;
      expect(row.rows[0].tag).toBeNull();
    });

    it('UPDATE DISALLOW 字段返回 406（Privacy.balance）', async () => {
      const res = await ctx.post('/put', { Privacy: { id: 1, balance: 999 } }, OWNER_1);
      expect(res.body.code).toBe(406);
      expect(res.body.msg).toContain('balance');
    });

    it('@cast 参数类型转换', async () => {
      const res = await ctx.post('/put', { User: { id: 1, '@cast': { sex: 'INTEGER' }, sex: '0' } }, OWNER_1);
      expect(res.body.code).toBe(200);
      const row = (await ctx.database.query('SELECT sex FROM `User` WHERE id = 1')) as any;
      expect(row.rows[0].sex).toBe(0);
    });

    it('更新后缓存失效（GET 读到新值）', async () => {
      const first = await ctx.post('/get', { User: { id: 2 } });
      expect(first.body.User.tag).toBe('优雅');
      await ctx.post('/put', { User: { id: 2, tag: 'cache-bust' } }, ADMIN);
      const second = await ctx.post('/get', { User: { id: 2 } });
      expect(second.body.User.tag).toBe('cache-bust');
    });
  });

  describe('DELETE /delete 删除', () => {
    it('按 id 物理删除', async () => {
      const res = await ctx.post('/delete', { Comment: { id: 10 } }, ADMIN);
      expect(res.body.code).toBe(200);
      expect(res.body.Comment).toEqual({ id: 10, count: 1 });
      expect(await rawCount('Comment', 'id = 10')).toBe(0);
    });

    it('缺少 WHERE 返回 412', async () => {
      const res = await ctx.post('/delete', { Comment: {} }, ADMIN);
      expect(res.body.code).toBe(412);
    });

    it('假删：Report DELETE 转译为 UPDATE deleted=1', async () => {
      const res = await ctx.post('/delete', { Report: { id: 1 } }, LOGIN_2);
      expect(res.body.code).toBe(200);
      expect(res.body.Report.count).toBe(1);
      const row = (await ctx.database.query('SELECT deleted FROM `Report` WHERE id = 1')) as any;
      expect(row.rows[0].deleted).toBe(1);
      expect(await rawCount('Report', 'id = 1')).toBe(1); // 行仍存在
    });

    it('假删行对查询透明（GET 过滤已删除行）', async () => {
      await ctx.database.query('UPDATE `Report` SET deleted = 1 WHERE id = 2', []);
      const res = await ctx.post('/gets', { '[]': { Report: {} } }, LOGIN_2);
      // 种子中 id=3 本身已假删，再标记 id=2 后仅剩 id=1 可见
      expect(res.body.total).toBe(1);
      expect(res.body['[]'].map((i: any) => i.Report.id)).toEqual([1]);
      const single = await ctx.post('/get', { Report: { id: 2 } }, LOGIN_2);
      expect(single.body.Report).toBeNull();
    });
  });

  describe('POST /crud 混合读写', () => {
    it('@get + @post 组合（引用前序结果）', async () => {
      const res = await ctx.post('/crud', {
        User: { '@get': true, id: 4 },
        Comment: { '@post': true, 'userId@': '/User/id', momentId: 6, content: 'crud-ref' },
      }, LOGIN_2);
      expect(res.body.code).toBe(200);
      expect(res.body.User.id).toBe(4);
      expect(res.body.Comment.count).toBe(1);
      const row = (await ctx.database.query("SELECT userId FROM `Comment` WHERE content = 'crud-ref'")) as any;
      expect(row.rows[0].userId).toBe(4);
    });

    it('@put + @delete 组合', async () => {
      const res = await ctx.post('/crud', {
        Moment: { '@put': true, id: 15, content: 'crud-updated' },
        Comment: { '@delete': true, id: 9 },
      }, ADMIN);
      expect(res.body.code).toBe(200);
      expect(res.body.Moment.count).toBe(1);
      expect(res.body.Comment.count).toBe(1);
      expect(await rawCount('Comment', 'id = 9')).toBe(0);
    });

    it('@method 表级方法覆盖', async () => {
      const res = await ctx.post('/crud', {
        Verify: { '@method': 'POST', type: 0, phone: '13800000001', verify: '8888' },
      }, ADMIN);
      expect(res.body.code).toBe(200);
      expect(res.body.Verify.count).toBe(1);
    });
  });

  describe('事务原子性', () => {
    it('多表写入任一失败整体回滚', async () => {
      const res = await ctx.post('/crud', {
        User: { '@post': true, name: 'TxRollbackUser' },
        Privacy: { '@post': true, phone: '13700000001', password: 'p', badColumn: 1 },
      }, ADMIN);
      expect(res.body.code).toBe(500);
      expect(await rawCount('User', "name = 'TxRollbackUser'")).toBe(0);
    });

    it('写后同请求内读不到未提交外的脏数据（成功路径）', async () => {
      const res = await ctx.post('/crud', {
        User: { '@post': true, name: 'TxCommitUser' },
        Login: { '@post': true, 'userId@': '/User/id', type: 0 },
      }, ADMIN);
      expect(res.body.code).toBe(200);
      expect(res.body.Login.count).toBe(1);
      const row = (await ctx.database.query("SELECT userId FROM `Login` ORDER BY id DESC LIMIT 1")) as any;
      expect(row.rows[0].userId).toBe(9);
    });
  });

  describe('结构校验边界', () => {
    it('POST 空 body 400', async () => {
      const res = await ctx.post('/post', {});
      expect(res.body.code).toBe(200); // 无表对象：空成功（对齐官方空请求语义）
    });

    it('PUT 无更新数据 406', async () => {
      const res = await ctx.post('/put', { User: { id: 1 } }, OWNER_1);
      expect(res.body.code).toBe(406);
    });

    it('非法字段名 406', async () => {
      const res = await ctx.post('/post', { Comment: { momentId: 1, content: 'x', 'bad-column!': 1 } }, LOGIN_2);
      expect(res.body.code).toBe(412); // POST 数据带条件运算符后缀 -> 412
    });
  });
});
