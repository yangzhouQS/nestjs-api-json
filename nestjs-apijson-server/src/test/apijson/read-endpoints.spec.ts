/**
 * 查询类官方端点单测（/get /gets /head /heads）
 * 覆盖全部查询配置属性：@column/@order/@group/@having/@combine/@raw/@cast/@json/@string/@trim/
 * @role/@database/@schema/@datasource/@explain/@cache/@join、count/page/query/compat、
 * 全量条件运算符、引用赋值与子查询
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  createSqliteTestApp,
  closeSqliteTestApp,
  SqliteTestContext,
  LOGIN_2,
  OWNER_1,
} from '@/test/sqlite-test.util';

describe('APIJSON 查询端点（SQLite 模拟）', () => {
  let ctx: SqliteTestContext;

  beforeAll(async () => {
    ctx = await createSqliteTestApp();
  });

  afterAll(async () => {
    await closeSqliteTestApp(ctx);
  });

  describe('POST /get 单对象查询', () => {
    it('按 id 精确查询命中', async () => {
      const res = await ctx.post('/get', { User: { id: 1 } });
      expect(res.status).toBe(200);
      expect(res.body.code).toBe(200);
      expect(res.body.User).toMatchObject({ id: 1, name: 'Tommy', sex: 1 });
    });

    it('未命中返回 null（仍 200）', async () => {
      const res = await ctx.post('/get', { User: { id: 999 } });
      expect(res.body.code).toBe(200);
      expect(res.body.User).toBeNull();
    });

    it('游客可读公开表（无 Authorization）', async () => {
      const res = await ctx.post('/get', { Moment: { id: 1 } });
      expect(res.body.code).toBe(200);
      expect(res.body.Moment.content).toBe('今天天气很好');
    });

    it('多表并行查询', async () => {
      const res = await ctx.post('/get', { User: { id: 2 }, Moment: { id: 2 } });
      expect(res.body.code).toBe(200);
      expect(res.body.User.name).toBe('Lemon');
      expect(res.body.Moment.userId).toBe(2);
    });

    it('空对象请求返回 200', async () => {
      const res = await ctx.post('/get', {});
      expect(res.body.code).toBe(200);
    });

    it('tag/version 全局键被忽略', async () => {
      const res = await ctx.post('/get', { tag: 'demo', version: '1.0', User: { id: 1 } });
      expect(res.body.code).toBe(200);
      expect(res.body.User.id).toBe(1);
    });

    it('format:true 输出 ok 标记', async () => {
      const res = await ctx.post('/get', { format: true, User: { id: 1 } });
      expect(res.body.code).toBe(200);
      expect(res.body.ok).toBe(true);
    });
  });

  describe('@column 列选择', () => {
    it('列裁剪 + 别名重命名', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@column': 'id,name:userName' } });
      expect(res.body.User).toEqual({ id: 1, userName: 'Tommy' });
    });

    it('聚合函数列 count(id):total', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@column': 'count(id):total' } });
      expect(res.body.User.total).toBe(1);
    });

    it('left()/right() MySQL 函数兼容', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@column': 'left(date,4):year,right(date,2):tail' } });
      expect(res.body.User.year).toBe('2017');
      expect(res.body.User.tail).toBe('50');
    });

    it('DISTINCT 列', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { '@column': 'DISTINCT sex', '@order': 'sex+' } } }, LOGIN_2);
      expect(res.body.code).toBe(200);
      const sexes = res.body['[]'].map((i: any) => i.User.sex);
      expect(sexes).toEqual([0, 1]);
    });

    it('非法列表达式返回 406', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@column': 'id;DROP TABLE User' } });
      expect(res.body.code).toBe(406);
    });
  });

  describe('@order 排序', () => {
    it('id- 倒序', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { '@order': 'id-', count: 3 } } }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.User.id)).toEqual([8, 7, 6]);
    });

    it('多列混合排序 sex+,id-', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { '@order': 'sex+,id-', count: 4 } } }, LOGIN_2);
      const ids = res.body['[]'].map((i: any) => i.User.id);
      expect(ids).toEqual([8, 6, 4, 7]); // sex=0 倒序后 sex=1 最大 id
    });
  });

  describe('分页 count/page/query/compat', () => {
    it('默认分页返回 total/count/page/info', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { }, count: 5, page: 0 } }, LOGIN_2);
      expect(res.body['[]']).toHaveLength(5);
      expect(res.body.total).toBe(8);
      expect(res.body.count).toBe(5);
      expect(res.body.page).toBe(0);
      expect(res.body.info).toMatchObject({ total: 8, count: 5, page: 0, pages: 2 });
    });

    it('page 偏移翻页', async () => {
      const res = await ctx.post('/gets', { '[]': { User: {}, count: 5, page: 1 } }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.User.id)).toEqual([6, 7, 8]);
    });

    it('User[] 内层表形态等价 [] 包装', async () => {
      const res = await ctx.post('/gets', { 'User[]': { User: { 'sex': 1 }, count: 10 } }, LOGIN_2);
      expect(res.body['[]']).toHaveLength(5);
      expect(res.body.total).toBe(5);
    });

    it('query=1 仅返回数据不返回 total', async () => {
      const res = await ctx.post('/gets', { '[]': { User: {}, query: 1, count: 2 } }, LOGIN_2);
      expect(res.body['[]']).toHaveLength(2);
      expect(res.body.total).toBeUndefined();
    });

    it('query=0 仅返回 total', async () => {
      const res = await ctx.post('/gets', { '[]': { User: {}, query: 0 } }, LOGIN_2);
      expect(res.body.total).toBe(8);
    });

    it('count=0 返回空数组但保留 total', async () => {
      const res = await ctx.post('/gets', { '[]': { User: {}, count: 0 } }, LOGIN_2);
      expect(res.body['[]']).toEqual([]);
      expect(res.body.total).toBe(8);
    });

    it('compat=true 从 page=1 起翻页', async () => {
      const res = await ctx.post('/gets', { '[]': { User: {}, compat: true, page: 1, count: 3 } }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.User.id)).toEqual([1, 2, 3]);
    });

    it('count 超限返回 416', async () => {
      const res = await ctx.post('/gets', { '[]': { User: {}, count: 1000 } }, LOGIN_2);
      expect(res.body.code).toBe(416);
    });

    it('page 超限返回 416', async () => {
      const res = await ctx.post('/gets', { '[]': { User: {}, page: 200 } }, LOGIN_2);
      expect(res.body.code).toBe(416);
    });
  });

  describe('条件运算符全量覆盖', () => {
    it('等值匹配', async () => {
      const res = await ctx.post('/get', { User: { name: 'Tesla' } });
      expect(res.body.User.id).toBe(4);
    });

    it('id{} IN 范围', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'id{}': [1, 3, 5] } } }, LOGIN_2);
      expect(res.body.total).toBe(3);
    });

    it('id{} 空数组恒不命中', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'id{}': [] } } }, LOGIN_2);
      expect(res.body.total).toBe(0);
    });

    it('id!{} 空数组取反后命中全部（空集合不能生成 IN ()）', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'id!{}': [] } } }, LOGIN_2);
      expect(res.body.code).toBe(200);
      expect(res.body.total).toBe(8);
    });

    it('id{} 比较串 + | 逻辑', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'id{}': ['>=7', '|<=1'] } } }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.User.id).sort()).toEqual([1, 7, 8]);
    });

    it('id!{} NOT IN', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'id!{}': [1, 2, 3, 4, 5, 6, 7] } } }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.User.id)).toEqual([8]);
    });

    it('> >= < <= 比较组合', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'id>=': 3, 'id<': 6, 'id>': 3, 'id<=': 5 } } }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.User.id)).toEqual([4, 5]);
    });

    it('id% BETWEEN（数组与逗号串）', async () => {
      const arrayForm = await ctx.post('/gets', { '[]': { Moment: { 'id%': [1, 3] } } }, LOGIN_2);
      expect(arrayForm.body.total).toBe(3);
      const stringForm = await ctx.post('/gets', { '[]': { Moment: { 'id%': '1,3' } } }, LOGIN_2);
      expect(stringForm.body.total).toBe(3);
    });

    it('id!% NOT BETWEEN', async () => {
      const res = await ctx.post('/gets', { '[]': { Moment: { 'id!%': [2, 15] } } }, LOGIN_2);
      expect(res.body.total).toBe(1);
    });

    it('name$ 模糊搜索（自动包裹与显式通配）', async () => {
      const auto = await ctx.post('/get', { User: { 'name$': 'om' } });
      expect(auto.body.User.id).toBe(1); // Tommy
      const wildcard = await ctx.post('/get', { User: { 'name$': 'T%' } });
      expect(wildcard.body.User.id).toBe(1);
    });

    it('name~ 正则匹配 / name*~ 正则取反', async () => {
      const hit = await ctx.post('/gets', { '[]': { User: { 'name~': '^T' } } }, LOGIN_2);
      expect(hit.body.total).toBe(3);
      const miss = await ctx.post('/gets', { '[]': { User: { 'name*~': '^T' } } }, LOGIN_2);
      expect(miss.body.total).toBe(5);
    });

    it('id! 取反等值', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'id!': 1 } } }, LOGIN_2);
      expect(res.body.total).toBe(7);
    });

    it('tag IS NULL / tag! IS NOT NULL', async () => {
      const isNull = await ctx.post('/gets', { '[]': { User: { 'tag': null } } }, LOGIN_2);
      expect(isNull.body['[]'].map((i: any) => i.User.id)).toEqual([6, 8]);
      const notNull = await ctx.post('/gets', { '[]': { User: { 'tag!': null } } }, LOGIN_2);
      expect(notNull.body.total).toBe(6);
    });

    it('name[ 长度函数条件', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'name[': 5 } } }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.User.name).sort()).toEqual(['Green', 'Lemon', 'Tesla', 'Tommy']);
    });

    it('contactIdList{ JSON 长度条件', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'contactIdList{': 2 } } }, LOGIN_2);
      expect(res.body.total).toBe(3); // Tommy/Lemon/Test
    });

    it('praiseUserIdList<> JSON 数组包含', async () => {
      const res = await ctx.post('/gets', { '[]': { Moment: { 'praiseUserIdList<>': 2 } } }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.Moment.id)).toEqual([1, 6, 9, 13]);
    });

    it('praiseUserIdList!<> JSON 数组不包含', async () => {
      const res = await ctx.post('/gets', { '[]': { Moment: { 'praiseUserIdList!<>': 2 } } }, LOGIN_2);
      expect(res.body.total).toBe(11);
    });

    it('praiseUserIdList}{ JSON 路径存在', async () => {
      const res = await ctx.post('/gets', { '[]': { Moment: { 'praiseUserIdList}{': '0' } } }, LOGIN_2);
      expect(res.body.total).toBe(13);
    });
  });

  describe('@combine 条件组合', () => {
    it('OR 组合：name$ | id>', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'name$': 'T', 'id>': 5, '@combine': 'name$ | id>' } } }, LOGIN_2);
      expect(res.body.total).toBe(6); // 1/3/4 命中 T + 6/7/8
    });

    it('AND 组合：userId & content$', async () => {
      const res = await ctx.post('/gets', { '[]': { Moment: { 'userId': 1, 'content$': '天', '@combine': 'userId & content$' } } }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.Moment.id)).toEqual([1]);
    });

    it('组合外条件默认 AND 叠加', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'sex': 1, 'name$': 'T', 'id<': 5, '@combine': 'name$ & id<' } } }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.User.id)).toEqual([1, 3]);
    });

    it('OR 组合与组合外条件叠加时，组合整体加括号', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { 'sex': 1, 'name$': 'T', 'id<': 5, '@combine': 'name$ | id<' } } }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.User.id)).toEqual([1, 2, 3]);
    });

    it('OR 组合不能绕过假删过滤', async () => {
      const plain = await ctx.post('/gets', { '[]': { Report: { 'id>': 0 } } }, LOGIN_2);
      const combined = await ctx.post('/gets', { '[]': { Report: { 'id>': 0, 'id<': 999, '@combine': 'id> | id<' } } }, LOGIN_2);
      expect(combined.body.code).toBe(200);
      expect(combined.body.total).toBe(plain.body.total);
    });

    it('OR 组合不能绕过负责人行级过滤', async () => {
      const res = await ctx.post('/gets', { '[]': { Moment: { '@role': 'OWNER', 'id>': 0, 'id<': 999, '@combine': 'id> | id<' } } }, OWNER_1);
      expect(res.body.code).toBe(200);
      expect(res.body.total).toBe(4);
      expect(res.body['[]'].every((item: any) => item.Moment.userId === 1)).toBe(true);
    });
  });

  describe('@group / @having 聚合', () => {
    it('按用户分组统计动态数 + HAVING 过滤', async () => {
      const res = await ctx.post('/gets', {
        '[]': { Moment: { '@column': 'userId,count(id):total', '@group': 'userId', '@having': 'count(id) > 2', '@order': 'userId+' } },
      }, LOGIN_2);
      expect(res.body['[]']).toEqual([
        { Moment: { userId: 1, total: 4 } },
        { Moment: { userId: 2, total: 4 } },
      ]);
      expect(res.body.total).toBe(2);
    });

    it('@having 引用列别名时分组的 total 仍然正确', async () => {
      const res = await ctx.post('/gets', {
        '[]': { Moment: { '@column': 'userId,count(id):total', '@group': 'userId', '@having': 'total > 2', '@order': 'userId+' } },
      }, LOGIN_2);
      expect(res.body.code).toBe(200);
      expect(res.body['[]']).toEqual([
        { Moment: { userId: 1, total: 4 } },
        { Moment: { userId: 2, total: 4 } },
      ]);
      expect(res.body.total).toBe(2);
    });

    it('@having& 多条件 AND', async () => {
      const res = await ctx.post('/gets', {
        '[]': { Moment: { '@column': 'userId,count(id):total', '@group': 'userId', '@having&': 'count(id) > 1, count(id) < 4' } },
      }, LOGIN_2);
      expect(res.body['[]'].map((i: any) => i.Moment.userId)).toEqual([3, 4]);
    });
  });

  describe('引用赋值与子查询', () => {
    it('跨表单值引用 /User/id', async () => {
      const res = await ctx.post('/get', { User: { id: 2 }, Comment: { 'userId@': '/User/id' } });
      expect(res.body.Comment).toMatchObject({ id: 1, userId: 2, content: '天气是很好' });
    });

    it('数组引用 []/User/id 作为 IN 条件', async () => {
      const res = await ctx.post('/get', { 'User[]': { User: { 'id<=': 3 } }, Comment: { 'userId{}@': '[]/User/id' } }, LOGIN_2);
      // /get 端点携带数组键自动升级 GETS：Comment 以数组形态返回于 []
      const items = res.body['[]'].map((i: any) => i.Comment);
      expect(items.length).toBe(5); // 用户 1/2/3 的全部评论
      for (const comment of items) {
        expect(comment.userId).toBeLessThanOrEqual(3);
      }
    });

    it('{} 子查询 {from, @column}', async () => {
      const res = await ctx.post('/gets', {
        '[]': { User: { 'id{}': { from: 'Moment', 'userId>': 0, '@column': 'userId' } } },
      }, LOGIN_2);
      expect(res.body.total).toBe(7); // 拥有动态的用户：1-5、7、8（用户 6 无动态）
      expect(res.body['[]'].map((i: any) => i.User.id)).toEqual([1, 2, 3, 4, 5, 7, 8]);
    });

    it('{} 子查询 @column 数组形态与字符串形态等价', async () => {
      const res = await ctx.post('/gets', {
        '[]': { User: { 'id{}': { from: 'Moment', 'userId>': 0, '@column': ['userId'] } } },
      }, LOGIN_2);
      expect(res.body.code).toBe(200);
      expect(res.body.total).toBe(7);
      expect(res.body['[]'].map((i: any) => i.User.id)).toEqual([1, 2, 3, 4, 5, 7, 8]);
    });

    it('引用不存在的表返回 404', async () => {
      const res = await ctx.post('/get', { User: { id: 1 }, Comment: { 'userId@': '/Ghost/id' } });
      expect(res.body.code).toBe(404);
    });
  });

  describe('@join 表关联', () => {
    it('APP JOIN 内存关联 @/Comment/id/userId@', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@join': '@/Comment/id/userId@' } });
      expect(res.body.code).toBe(200);
      expect(res.body.User.Comment).toMatchObject({ userId: 1, content: '一起学习' });
    });

    it('INNER JOIN &/Comment/id/userId@ + 跨表列', async () => {
      const res = await ctx.post('/gets', {
        '[]': {
          User: {
            '@join': '&/Comment/id/userId@',
            '@column': 'User.id,User.name,Comment.content:comment',
            'User.id{}': [1, 2],
          },
        },
      }, LOGIN_2);
      // 未指定 @order 时各数据库返回的行顺序不同，这里只断言结果集合（按用户 id 与评论内容排序后比较）
      const rows = (res.body['[]'] as any[]).map((item) => item.User as { id: number; comment: string });
      const byCodePoint = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
      rows.sort((left, right) => left.id - right.id || byCodePoint(left.comment, right.comment));
      expect(rows).toEqual([
        { id: 1, name: 'Tommy', comment: '一起学习' },
        { id: 1, name: 'Tommy', comment: '同贺' },
        { id: 2, name: 'Lemon', comment: '天气是很好' },
      ]);
    });

    it('LEFT JOIN </Login/id/userId@ 无匹配行为 NULL', async () => {
      const res = await ctx.post('/get', {
        User: { id: 4, '@join': '</Login/id/userId@', '@column': 'User.id,Login.userId:loginUserId' },
      }, OWNER_1);
      expect(res.body.User).toEqual({ id: 4, loginUserId: null });
    });

    it('RIGHT JOIN >/User/userId/id@', async () => {
      const res = await ctx.post('/get', {
        Login: { userId: 1, '@join': '>/User/userId/id@', '@column': 'Login.id,User.name' },
      }, OWNER_1);
      expect(res.body.Login).toMatchObject({ id: 1, name: 'Tommy' });
    });

    it('CROSS JOIN */Comment 笛卡尔积', async () => {
      const res = await ctx.post('/gets', { '[]': { User: { '@join': '*/Comment', 'User.id': 1, count: 5 } } }, LOGIN_2);
      expect(res.body['[]']).toHaveLength(5);
      expect(res.body.total).toBe(10);
    });

    it('FULL JOIN |/Login/id/userId@ UNION 模拟', async () => {
      const res = await ctx.post('/gets', {
        '[]': { User: { '@join': '|/Login/id/userId@', '@column': 'User.id,Login.userId:loginUserId', '@order': 'User.id+' } },
      }, OWNER_1);
      expect(res.body.code).toBe(200);
      expect(res.body['[]'].length).toBeGreaterThanOrEqual(8);
    });

    it('FULL JOIN 的 total 包含右段无主表匹配的行（gets 与 heads 一致）', async () => {
      await ctx.database.query('INSERT INTO `Login` (`userId`, `type`) VALUES (999, 0)', []);
      try {
        const list = await ctx.post('/gets', {
          '[]': { User: { '@join': '|/Login/id/userId@', '@column': 'User.id,Login.userId:loginUserId' } },
        }, OWNER_1);
        expect(list.body.code).toBe(200);
        expect(list.body.total).toBeGreaterThanOrEqual(9);
        expect(list.body.total).toBe(list.body['[]'].length);

        const head = await ctx.post('/heads', { '[]': { User: { '@join': '|/Login/id/userId@' } } }, OWNER_1);
        expect(head.body.code).toBe(200);
        expect(Number(head.body.total)).toBe(list.body.total);
      } finally {
        await ctx.database.query('DELETE FROM `Login` WHERE `userId` = 999', []);
      }
    });

    it('@join 配置不合法返回 406', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@join': 'bad-format' } });
      expect(res.body.code).toBe(406);
    });
  });

  describe('嵌套子表', () => {
    it('对象嵌套：User 内嵌 Moment 列表', async () => {
      const res = await ctx.post('/get', { User: { id: 1, Moment: { 'userId@': '/User/id' } } }, LOGIN_2);
      const moments = res.body.User.Moment;
      expect(moments).toHaveLength(4);
      expect(moments[0].Moment).toMatchObject({ userId: 1 });
    });

    it('数组嵌套：User 内嵌 [] 子数组', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '[]': { Moment: { 'userId@': '/User/id', count: 2, '@order': 'id+' } } } }, LOGIN_2);
      expect(res.body.User['[]']).toHaveLength(2);
      expect(res.body.User['[]'][0].Moment.id).toBe(1);
    });

    it('深层嵌套：User -> Moment -> Comment', async () => {
      const res = await ctx.post('/get', {
        User: {
          id: 1,
          Moment: { 'userId@': '/User/id' },
          '[]': { Moment: { 'userId@': '/User/id' } },
        },
      }, LOGIN_2);
      expect(res.body.code).toBe(200);
      expect(res.body.User.Moment).toHaveLength(4);
      expect(res.body.User['[]']).toHaveLength(4);
    });
  });

  describe('字段指令 @json/@string/@trim/@cast/@raw', () => {
    it('@json 自动解析 JSON 列', async () => {
      const res = await ctx.post('/get', { Moment: { id: 1, '@json': 'praiseUserIdList' } });
      expect(res.body.Moment.praiseUserIdList).toEqual([2, 3]);
    });

    it('@string 序列化非字符串值', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@string': ['sex'] } });
      expect(res.body.User.sex).toBe('1');
    });

    it('@trim 去除首尾空白', async () => {
      const insert = (await ctx.database.query("INSERT INTO `User` (`name`) VALUES ('   Padded   ')", [])) as any;
      const res = await ctx.post('/get', { User: { id: insert.insertId, '@trim': ['name'] } });
      expect(res.body.User.name).toBe('Padded');
      await ctx.database.query('DELETE FROM `User` WHERE `id` = ?', [insert.insertId]);
    });

    it('@cast 条件参数类型转换', async () => {
      const res = await ctx.post('/get', { User: { '@cast': { id: 'INTEGER' }, id: '1' } });
      expect(res.body.User.id).toBe(1);
    });

    it('@raw 内联安全片段（OWNER）', async () => {
      const res = await ctx.post('/get', { User: { '@raw': 'id', id: '1' } }, OWNER_1);
      expect(res.body.User.id).toBe(1);
    });

    it('@raw 非法片段返回 406（OWNER）', async () => {
      const res = await ctx.post('/get', { User: { '@raw': 'id', id: '1; DROP TABLE User' } }, OWNER_1);
      expect(res.body.code).toBe(406);
    });
  });

  describe('其它指令与全局键', () => {
    it('@role/@database/@schema/@datasource 全部可声明', async () => {
      const res = await ctx.post('/get', {
        '@database': 'SQLITE',
        '@schema': 'main',
        '@datasource': 'DS_1',
        User: { id: 1, '@role': 'LOGIN' },
      }, LOGIN_2);
      expect(res.body.code).toBe(200);
      expect(res.body.User.id).toBe(1);
    });

    it('@explain 执行计划不影响结果', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@explain': true } });
      expect(res.body.code).toBe(200);
      expect(res.body.User.id).toBe(1);
    });

    it('@cache RAM 显式跳过缓存', async () => {
      const res = await ctx.post('/get', { User: { id: 1, '@cache': 'RAM' } });
      expect(res.body.User.id).toBe(1);
    });

    it('查询不存在表被拒绝（fail-closed，游客 407）', async () => {
      const res = await ctx.post('/get', { Ghost: { id: 1 } });
      expect(res.body.code).toBe(407);
      expect(res.body.msg).toContain('未配置访问权限');
    });
  });

  describe('POST /head 与 /heads 计数', () => {
    it('/head 单表计数输出到表名键', async () => {
      const res = await ctx.post('/head', { User: { 'name$': 'T' } });
      expect(res.body.code).toBe(200);
      expect(res.body.User).toBe(3);
    });

    it('/heads 数组计数输出到 total', async () => {
      const res = await ctx.post('/heads', { '[]': { User: { 'sex': 1 } } }, LOGIN_2);
      expect(res.body.code).toBe(200);
      expect(res.body.total).toBe(5);
    });

    it('GET 端点自动升级：/get + 数组键按 GETS 处理', async () => {
      const res = await ctx.post('/get', { '[]': { User: { }, count: 2 } }, LOGIN_2);
      expect(res.body['[]']).toHaveLength(2);
      expect(res.body.total).toBe(8);
    });
  });
});
