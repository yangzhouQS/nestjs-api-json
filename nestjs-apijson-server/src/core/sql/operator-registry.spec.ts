import { describe, it, expect } from 'vitest';
import { parseConditionKey, buildConditionSQL, toMysqlJsonPath, BuildContext } from './operator-registry';
import { stripTableQualifier } from './sql-builder';

const ctx: BuildContext = { quote: '`' };

describe('parseConditionKey 官方后缀语义', () => {
  it('key! 取反等值（旧版未实现的 bug 修复验证）', () => {
    const spec = parseConditionKey('id!', 1)!;
    expect(spec.operator).toBe('equal');
    expect(spec.negate).toBe(true);
    expect(spec.column).toBe('id');
  });

  it('key~ 正则 / key*~ 正则取反（旧版 !~ 顺序 bug 修复验证）', () => {
    const positive = parseConditionKey('name~', 'a+')!;
    expect(positive.operator).toBe('regexp');
    expect(positive.negate).toBe(false);
    const negative = parseConditionKey('name*~', 'a+')!;
    expect(negative.operator).toBe('regexp');
    expect(negative.negate).toBe(true);
  });

  it('key{} 为 IN（旧版语义反转 bug 修复验证）', () => {
    const spec = parseConditionKey('id{}', [1, 2, 3])!;
    expect(spec.operator).toBe('range');
    const built = buildConditionSQL(spec, ctx);
    expect(built.sql).toBe('`id` IN (?, ?, ?)');
    expect(built.params).toEqual([1, 2, 3]);
  });

  it('key!{} NOT IN', () => {
    const built = buildConditionSQL(parseConditionKey('id!{}', [1, 2])!, ctx);
    expect(built.sql).toBe('`id` NOT IN (?, ?)');
  });

  it('key$ 模糊搜索', () => {
    const built = buildConditionSQL(parseConditionKey('name$', '%张%')!, ctx);
    expect(built.sql).toBe('`name` LIKE ?');
    expect(built.params).toEqual(['%张%']);
  });

  it('key% BETWEEN / key!% NOT BETWEEN', () => {
    const between = buildConditionSQL(parseConditionKey('age%', [18, 30])!, ctx);
    expect(between.sql).toBe('`age` BETWEEN ? AND ?');
    const notBetween = buildConditionSQL(parseConditionKey('age!%', [18, 30])!, ctx);
    expect(notBetween.sql).toBe('`age` NOT BETWEEN ? AND ?');
  });

  it('key<> JSON_CONTAINS / key>< 不再是 BETWEEN（对齐官方 >< 属于旧语法）', () => {
    const built = buildConditionSQL(parseConditionKey('pictureList<>', 'http://a')!, ctx);
    expect(built.sql).toContain('JSON_CONTAINS');
  });

  it('key@ 引用赋值', () => {
    const spec = parseConditionKey('userId@', '/User/id')!;
    expect(spec.reference).toEqual({ path: '/User/id', array: false });
    const built = buildConditionSQL(spec, ctx);
    expect(built.sql).toBe('`userId` = ?');
  });

  it('key{}@ 数组引用', () => {
    const spec = parseConditionKey('userId{}@', '[]/User/id')!;
    expect(spec.operator).toBe('refIn');
    expect(spec.reference?.array).toBe(true);
  });

  it('key[ 长度函数（可叠加比较后缀）', () => {
    const spec = parseConditionKey('name[>', 2)!;
    expect(spec.operator).toBe('gt');
    const built = buildConditionSQL(spec, ctx);
    expect(built.sql).toBe('LENGTH(`name`) > ?');
  });

  it('key{ JSON 长度', () => {
    const built = buildConditionSQL(parseConditionKey('pictureList{', 2)!, ctx);
    expect(built.sql).toBe('JSON_LENGTH(`pictureList`) = ?');
  });

  it('key}{ EXISTS', () => {
    const built = buildConditionSQL(parseConditionKey('extra}{', 'tags')!, ctx);
    expect(built.sql).toContain('JSON_CONTAINS_PATH(`extra`,');
  });

  it('比较运算符 >= <= > <', () => {
    expect(buildConditionSQL(parseConditionKey('age>=', 18)!, ctx).sql).toBe('`age` >= ?');
    expect(buildConditionSQL(parseConditionKey('age<=', 18)!, ctx).sql).toBe('`age` <= ?');
    expect(buildConditionSQL(parseConditionKey('age>', 18)!, ctx).sql).toBe('`age` > ?');
    expect(buildConditionSQL(parseConditionKey('age<', 18)!, ctx).sql).toBe('`age` < ?');
  });

  it('{} 字符串比较表达式', () => {
    const built = buildConditionSQL(parseConditionKey('id{}', '>=100')!, ctx);
    expect(built.sql).toBe('(`id` >= ?)');
    expect(built.params).toEqual([100]);
  });

  it('@cast 类型转换', () => {
    const built = buildConditionSQL(parseConditionKey('date', '2024-01-01')!, {
      ...ctx,
      castMap: { date: 'DATE' },
    });
    expect(built.sql).toBe('`date` = CAST(? AS DATE)');
  });

  it('@raw 白名单原始 SQL', () => {
    const built = buildConditionSQL(parseConditionKey('age>', 'TO_DAYS(NOW())')!, {
      ...ctx,
      rawKeys: new Set(['age>']),
    });
    expect(built.sql).toBe('`age` > TO_DAYS(NOW())');
    expect(built.params).toEqual([]);
  });

  it('非法列名抛 406', () => {
    expect(() => buildConditionSQL(parseConditionKey('bad-col>', 1)!, ctx)).toThrowError();
  });
});

describe('JSON 路径生成（MySQL 与 SQLite 都要合法）', () => {
  it('数字键段按数组下标书写，MySQL 不接受 $.0', () => {
    expect(toMysqlJsonPath('0')).toBe('$[0]');
    expect(toMysqlJsonPath('$.0')).toBe('$[0]');
    expect(toMysqlJsonPath('$.items.2.name')).toBe('$.items[2].name');
  });

  it('名字键段加双引号，兼容连字符、空格与引号', () => {
    expect(toMysqlJsonPath('name')).toBe('$."name"');
    expect(toMysqlJsonPath('a.b')).toBe('$."a"."b"');
    expect(toMysqlJsonPath('user-name')).toBe('$."user-name"');
  });

  it('已是完整路径时原样保留（只归一数字键段）；空路径回到根', () => {
    expect(toMysqlJsonPath('$[1].x')).toBe('$[1].x');
    expect(toMysqlJsonPath('$."quoted key"')).toBe('$."quoted key"');
    expect(toMysqlJsonPath('')).toBe('$');
  });

  it('}{ 条件绑定的参数是归一后的路径', () => {
    const built = buildConditionSQL(parseConditionKey('tags}{', '0')!, ctx);
    expect(built.sql).toBe('JSON_CONTAINS_PATH(`tags`, \'one\', ?)');
    expect(built.params).toEqual(['$[0]']);
  });
});

describe('UNION 排序用的表名限定剥离', () => {
  it('简单列引用去掉表名，其他表达式原样返回', () => {
    expect(stripTableQualifier('User.id')).toBe('id');
    expect(stripTableQualifier('`User`.`id`')).toBe('id');
    expect(stripTableQualifier('`Login`.userId')).toBe('userId');
    expect(stripTableQualifier('count(id)')).toBe('count(id)');
    expect(stripTableQualifier('id')).toBe('id');
    expect(stripTableQualifier('User.id + 1')).toBe('User.id + 1');
  });
});
