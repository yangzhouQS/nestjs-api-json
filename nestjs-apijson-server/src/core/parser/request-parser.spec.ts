import { describe, it, expect } from 'vitest';
import { parseRequest } from './request-parser';
import { RequestMethod } from '../protocol/request-method';
import { extractGlobalKeys } from '../protocol/global-keys';
import { buildTableSQL } from '../sql/sql-builder';

describe('request-parser 官方语法解析', () => {
  it('GET 单表 + 条件', () => {
    const parsed = parseRequest({ User: { id: 1 } }, RequestMethod.GET, {});
    expect(parsed.tables).toHaveLength(1);
    const spec = parsed.tables[0];
    expect(spec.name).toBe('User');
    expect(spec.method).toBe('GET');
    expect(spec.count).toBe(1);
  });

  it('[] 数组包装 + count/page 继承', () => {
    const parsed = parseRequest(
      { '[]': { User: { 'age>': 18 }, count: 5, page: 2 } },
      RequestMethod.GETS,
      {},
    );
    const spec = parsed.tables[0];
    expect(spec.isArray).toBe(true);
    expect(spec.name).toBe('User');
    expect(spec.count).toBe(5);
    expect(spec.page).toBe(2);
  });

  it('User[] 数组（内层表形态）', () => {
    const parsed = parseRequest({ 'User[]': { User: {}, count: 3 } }, RequestMethod.GETS, {});
    expect(parsed.tables[0].name).toBe('User');
    expect(parsed.tables[0].count).toBe(3);
  });

  it('全局键提取与逐表继承', () => {
    const request: any = { '@role': 'LOGIN', '@database': 'MYSQL', User: {} };
    const globals = extractGlobalKeys(request);
    expect(globals.role).toBe('LOGIN');
    expect(request['@role']).toBeUndefined();
    const parsed = parseRequest(request, RequestMethod.GET, globals);
    expect(parsed.tables[0].role).toBe('LOGIN');
    expect(parsed.tables[0].database).toBe('MYSQL');
  });

  it('@method 表级方法覆盖（CRUD 混合操作）', () => {
    const parsed = parseRequest(
      {
        User: { '@method': 'POST', name: 'a' },
        Moment: { '@put': true, id: 1, content: 'x' },
      },
      RequestMethod.CRUD,
      {},
    );
    expect(parsed.tables[0].method).toBe(RequestMethod.POST);
    expect(parsed.tables[1].method).toBe(RequestMethod.PUT);
  });

  it('PUT 数据与条件分离', () => {
    const parsed = parseRequest({ User: { id: 1, name: 'new', 'age>': 10 } }, RequestMethod.PUT, {});
    const spec = parsed.tables[0];
    expect(spec.data).toEqual({ name: 'new' });
    expect(spec.conditions.map((c) => c.rawKey)).toEqual(['id', 'age>']);
  });

  it('POST 数据 + 引用值', () => {
    const parsed = parseRequest(
      { User: { id: 1 }, Moment: { 'userId@': '/User/id', content: 'x' } },
      RequestMethod.POST,
      {},
    );
    expect(parsed.tables).toHaveLength(2);
    const moment = parsed.tables[1];
    expect(moment.method).toBe(RequestMethod.POST);
    expect(moment.dataReferences[0]).toEqual({ column: 'userId', path: '/User/id', array: false });
  });

  it('嵌套子表', () => {
    const parsed = parseRequest(
      { User: { id: 1, Moment: { 'userId@': '/User/id' } } },
      RequestMethod.GET,
      {},
    );
    expect(parsed.tables[0].children).toHaveLength(1);
    expect(parsed.tables[0].children[0].name).toBe('Moment');
  });

  it('@column 别名与函数', () => {
    const parsed = parseRequest(
      { User: { '@column': 'id,date:time,left(date,4):year', id: 1 } },
      RequestMethod.GET,
      {},
    );
    expect(parsed.tables[0].columns).toHaveLength(3);
    expect(parsed.tables[0].columns[1].alias).toBe('time');
  });

  it('@combine 引用条件 key', () => {
    const parsed = parseRequest(
      { User: { 'age>': 18, 'sex': 1, '@combine': 'age> | sex' } },
      RequestMethod.GETS,
      {},
    );
    expect(parsed.tables[0].combineNode).toBeDefined();
  });

  it('count 超限抛 416', () => {
    expect(() => parseRequest({ '[]': { User: {}, count: 1000 } }, RequestMethod.GETS, {})).toThrowError();
  });

  it('@join 解析', () => {
    const parsed = parseRequest(
      { User: { id: 1, '@join': '@/Comment/userId@' } },
      RequestMethod.GET,
      {},
    );
    expect(parsed.tables[0].joins[0].type).toBe('APP');
    expect(parsed.tables[0].joins[0].table).toBe('Comment');
  });

  it('{} 子查询值', () => {
    const parsed = parseRequest(
      { User: { 'id{}': { from: 'Moment', 'userId@': '/User/id' } } },
      RequestMethod.GETS,
      {},
    );
    expect(parsed.tables[0].subqueries.size).toBe(1);
  });
});

describe('sql-builder 生成', () => {
  it('GET 单表 SQL', () => {
    const parsed = parseRequest({ User: { id: 1 } }, RequestMethod.GET, {});
    const built = buildTableSQL(parsed.tables[0]);
    expect(built.sql).toBe('SELECT `User`.* FROM `User` WHERE `id` = ? LIMIT 1 OFFSET 0');
    expect(built.params).toEqual([1]);
  });

  it('GETS 数组 + @order + 分页', () => {
    const parsed = parseRequest(
      { '[]': { User: { 'age>': 18, '@order': 'id-', count: 5, page: 1 } } },
      RequestMethod.GETS,
      {},
    );
    const built = buildTableSQL(parsed.tables[0]);
    expect(built.sql).toBe('SELECT `User`.* FROM `User` WHERE `age` > ? ORDER BY id DESC LIMIT 5 OFFSET 5');
  });

  it('HEAD 生成 COUNT', () => {
    const parsed = parseRequest({ User: { 'age>': 18 } }, RequestMethod.HEAD, {});
    const built = buildTableSQL(parsed.tables[0]);
    expect(built.sql).toBe('SELECT COUNT(*) AS `total` FROM `User` WHERE `age` > ?');
  });

  it('POST INSERT 参数化', () => {
    const parsed = parseRequest({ User: { name: 'a', age: 1 } }, RequestMethod.POST, {});
    const built = buildTableSQL(parsed.tables[0]);
    expect(built.sql).toBe('INSERT INTO `User` (`name`, `age`) VALUES (?, ?)');
    expect(built.params).toEqual(['a', 1]);
  });

  it('PUT UPDATE SET/WHERE 分离', () => {
    const parsed = parseRequest({ User: { id: 1, name: 'b' } }, RequestMethod.PUT, {});
    const built = buildTableSQL(parsed.tables[0]);
    expect(built.sql).toBe('UPDATE `User` SET `name` = ? WHERE `id` = ?');
    expect(built.params).toEqual(['b', 1]);
  });

  it('DELETE 必须带条件', () => {
    const parsed = parseRequest({ User: { id: 1 } }, RequestMethod.DELETE, {});
    const built = buildTableSQL(parsed.tables[0]);
    expect(built.sql).toBe('DELETE FROM `User` WHERE `id` = ?');
    expect(() =>
      buildTableSQL(parseRequest({ User: {} }, RequestMethod.DELETE, {}).tables[0]),
    ).toThrowError();
  });

  it('INNER JOIN 生成单 SQL，APP JOIN 不生成 JOIN 子句', () => {
    const parsed = parseRequest(
      { User: { id: 1, '@join': '&/Comment/userId@' } },
      RequestMethod.GET,
      {},
    );
    const built = buildTableSQL(parsed.tables[0]);
    expect(built.sql).toContain('INNER JOIN `Comment` ON `Comment`.`userId` = `User`.`userId`');

    const appParsed = parseRequest({ User: { id: 1, '@join': '@/Comment/userId@' } }, RequestMethod.GET, {});
    const appBuilt = buildTableSQL(appParsed.tables[0]);
    expect(appBuilt.sql).not.toContain('JOIN');
  });

  it('@null PUT SET NULL', () => {
    const parsed = parseRequest(
      { User: { id: 1, name: 'x', '@null': 'tag' } },
      RequestMethod.PUT,
      {},
    );
    const built = buildTableSQL(parsed.tables[0]);
    expect(built.sql).toContain('`tag` = NULL');
  });

  it('GROUP BY + HAVING', () => {
    const parsed = parseRequest(
      {
        '[]': {
          Moment: { '@group': 'userId', '@having': 'COUNT(id) > 2', '@column': 'userId,COUNT(id):total', 'count': 100 },
        },
      },
      RequestMethod.GETS,
      {},
    );
    const built = buildTableSQL(parsed.tables[0]);
    expect(built.sql).toContain('GROUP BY userId');
    expect(built.sql).toContain('HAVING COUNT(id) > 2');
  });
});
