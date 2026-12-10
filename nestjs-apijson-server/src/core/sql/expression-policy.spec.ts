/**
 * 表达式安全策略单测：子查询关键词 / 括号深度 / 函数白名单 / @raw 片段
 */

import { describe, it, expect } from 'vitest';
import {
  hasSubqueryKeyword,
  maxParenDepth,
  hasUnknownFunction,
  isSafeRawFragment,
  enforceExpressionPolicy,
  FUNCTION_WHITELIST,
} from './expression-policy';
import { APIJSONError } from '../protocol/error-codes';

function thrownCode(fn: () => unknown): number | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof APIJSONError ? e.code : -1;
  }
}

describe('子查询关键词黑名单', () => {
  it('整词命中（大小写不敏感）', () => {
    expect(hasSubqueryKeyword('(SELECT password FROM Privacy LIMIT 1)')).toBe(true);
    expect(hasSubqueryKeyword('id union all x')).toBe(true);
    expect(hasSubqueryKeyword('a Join b')).toBe(true);
    expect(hasSubqueryKeyword('INSERT INTO t')).toBe(true);
    expect(hasSubqueryKeyword('drop table t')).toBe(true);
  });

  it('普通列与函数不误伤', () => {
    expect(hasSubqueryKeyword('count(id)')).toBe(false);
    expect(hasSubqueryKeyword('date_format(date, 1)')).toBe(false);
    expect(hasSubqueryKeyword('userId')).toBe(false);
    expect(hasSubqueryKeyword('information')).toBe(false);
  });
});

describe('括号深度', () => {
  it('count(id) 深度 1，嵌套两层深度 2', () => {
    expect(maxParenDepth('count(id)')).toBe(1);
    expect(maxParenDepth('max(count(id))')).toBe(2);
    expect(maxParenDepth('id')).toBe(0);
  });

  it('三层嵌套深度 3', () => {
    expect(maxParenDepth('abs(round(floor(id)))')).toBe(3);
  });
});

describe('函数白名单', () => {
  it('白名单内函数（大小写不敏感）通过', () => {
    expect(hasUnknownFunction('count(id)')).toBe(false);
    expect(hasUnknownFunction('COUNT(id)')).toBe(false);
    expect(hasUnknownFunction('max(id), min(id), sum(id), avg(id)')).toBe(false);
    expect(hasUnknownFunction('left(date, 4)')).toBe(false);
    expect(hasUnknownFunction('json_contains(tags, 1)')).toBe(false);
    expect(hasUnknownFunction('DISTINCT sex')).toBe(false);
  });

  it('白名单外函数命中', () => {
    expect(hasUnknownFunction('hack_fn(id)')).toBe(true);
    expect(hasUnknownFunction('load_file(name)')).toBe(true);
    expect(FUNCTION_WHITELIST).not.toContain('hack_fn');
  });
});

describe('@raw 片段校验', () => {
  it('合法片段通过', () => {
    expect(isSafeRawFragment('1')).toBe(true);
    expect(isSafeRawFragment("name = 'Tom' AND id > 0")).toBe(true);
    expect(isSafeRawFragment('TO_DAYS(NOW())')).toBe(true);
  });

  it('禁止 ; -- /* 与 select/union', () => {
    expect(isSafeRawFragment('1; DROP TABLE User')).toBe(false);
    expect(isSafeRawFragment('1 -- comment')).toBe(false);
    expect(isSafeRawFragment('1 /* comment */')).toBe(false);
    expect(isSafeRawFragment('id IN (select id from Privacy)')).toBe(false);
    expect(isSafeRawFragment('1 union all select 2')).toBe(false);
  });
});

describe('enforceExpressionPolicy', () => {
  it('子查询、深层嵌套、白名单外函数均抛 406', () => {
    expect(thrownCode(() => enforceExpressionPolicy('(SELECT password FROM Privacy LIMIT 1)', '@column'))).toBe(406);
    expect(thrownCode(() => enforceExpressionPolicy('abs(round(floor(id)))', '@column'))).toBe(406);
    expect(thrownCode(() => enforceExpressionPolicy('hack_fn(id)', '@having'))).toBe(406);
  });

  it('合法表达式通过', () => {
    expect(() => enforceExpressionPolicy('count(id) > 2', '@having')).not.toThrow();
    expect(() => enforceExpressionPolicy('userId,count(id):total', '@column')).not.toThrow();
  });
});
