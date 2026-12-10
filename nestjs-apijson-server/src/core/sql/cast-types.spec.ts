/**
 * @cast 类型白名单与方言映射单测
 */

import { describe, it, expect } from 'vitest';
import { CAST_TYPES, validateCastType, castTypeForDialect } from './cast-types';
import { APIJSONError } from '../protocol/error-codes';

function thrownCode(fn: () => unknown): number | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof APIJSONError ? e.code : -1;
  }
}

describe('validateCastType 白名单', () => {
  it('9 个合法类型大小写不敏感通过并规范为大写', () => {
    expect(CAST_TYPES).toHaveLength(9);
    expect(validateCastType('SIGNED')).toBe('SIGNED');
    expect(validateCastType('unsigned')).toBe('UNSIGNED');
    expect(validateCastType(' Integer ')).toBe('INTEGER');
    expect(validateCastType('decimal')).toBe('DECIMAL');
    expect(validateCastType('char')).toBe('CHAR');
    expect(validateCastType('date')).toBe('DATE');
    expect(validateCastType('datetime')).toBe('DATETIME');
    expect(validateCastType('time')).toBe('TIME');
    expect(validateCastType('json')).toBe('JSON');
  });

  it('注入串返回 406', () => {
    expect(thrownCode(() => validateCastType('SIGNED) OR 1=1 OR userId >= ? -- '))).toBe(406);
  });

  it('未知类型返回 406', () => {
    expect(thrownCode(() => validateCastType('FLOAT'))).toBe(406);
    expect(thrownCode(() => validateCastType(''))).toBe(406);
  });
});

describe('castTypeForDialect 方言映射', () => {
  it('MySQL 上 INTEGER 映射为 SIGNED', () => {
    expect(castTypeForDialect('INTEGER', 'mysql')).toBe('SIGNED');
    expect(castTypeForDialect('integer', 'mysql')).toBe('SIGNED');
  });

  it('SQLite 上 SIGNED/UNSIGNED 映射为 INTEGER', () => {
    expect(castTypeForDialect('SIGNED', 'sqlite')).toBe('INTEGER');
    expect(castTypeForDialect('UNSIGNED', 'sqlite')).toBe('INTEGER');
    expect(castTypeForDialect('INTEGER', 'sqlite')).toBe('INTEGER');
  });

  it('无需映射的类型原样返回（大写）', () => {
    expect(castTypeForDialect('SIGNED', 'mysql')).toBe('SIGNED');
    expect(castTypeForDialect('date', 'sqlite')).toBe('DATE');
    expect(castTypeForDialect('JSON', 'mysql')).toBe('JSON');
    expect(castTypeForDialect('DECIMAL')).toBe('DECIMAL');
  });
});
