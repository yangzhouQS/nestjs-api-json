import { describe, it, expect } from 'vitest';
import { parseCombineExpression, buildCombineSQL } from './combine-parser';

describe('@combine 逻辑组合', () => {
  const conditionMap = new Map<string, string>([
    ['id!{}', '`id` NOT IN (?, ?)'],
    ['sex', '`sex` = ?'],
    ['name$', "`name` LIKE ?"],
    ['tag$', "`tag` LIKE ?"],
  ]);

  it('AND / OR / NOT 组合', () => {
    const { root } = parseCombineExpression('id!{}, &sex, !(name$ | tag$)');
    expect(root).not.toBeNull();
    const { sql } = buildCombineSQL(root!, conditionMap);
    expect(sql).toBe('`id` NOT IN (?, ?) AND `sex` = ? AND NOT (`name` LIKE ? OR `tag` LIKE ?)');
  });

  it('缺失 key：ALLOW_MISSING 时降级为 1=1', () => {
    const { root } = parseCombineExpression('missingKey, sex');
    const { sql, missingKeys } = buildCombineSQL(root!, conditionMap, true);
    expect(missingKeys).toEqual(['missingKey']);
    expect(sql).toContain('1 = 1');
  });

  it('缺失 key：严格模式抛 412', () => {
    const { root } = parseCombineExpression('missingKey');
    expect(() => buildCombineSQL(root!, conditionMap, false)).toThrowError();
  });

  it('嵌套深度超过 2 抛 412', () => {
    expect(() => parseCombineExpression('(((sex)))')).toThrowError();
  });

  it('组合项数超过 5 抛 412', () => {
    expect(() => parseCombineExpression('a, b, c, d, e, f')).toThrowError();
  });

  it('括号不匹配抛 412', () => {
    expect(() => parseCombineExpression('(sex')).toThrowError();
  });
});
