/**
 * @cast 类型白名单与数据库方言映射
 * 白名单外类型解析期拒绝（406）；拼接期按方言转译：
 * MySQL 的 CAST 不接受 INTEGER（映射为 SIGNED），SQLite 不接受 SIGNED/UNSIGNED（映射为 INTEGER）
 */

import { errIllegalArgument } from '../protocol/error-codes';

/** 允许的 @cast 类型（大小写不敏感） */
export const CAST_TYPES = [
  'SIGNED',
  'UNSIGNED',
  'INTEGER',
  'DECIMAL',
  'CHAR',
  'DATE',
  'DATETIME',
  'TIME',
  'JSON',
] as const;

const CAST_TYPE_SET = new Set<string>(CAST_TYPES);

/** 校验 @cast 类型：合法时返回规范大写形式，非法抛 406 */
export function validateCastType(type: string): string {
  const canonical = String(type ?? '').trim().toUpperCase();
  if (!CAST_TYPE_SET.has(canonical)) {
    throw errIllegalArgument(`@cast 类型不合法：${type}`);
  }
  return canonical;
}

/** 按数据库方言映射 CAST 类型（databaseType 取 DatabaseService 配置的 type） */
export function castTypeForDialect(type: string, databaseType?: string): string {
  const canonical = String(type ?? '').trim().toUpperCase();
  if (databaseType === 'mysql' && canonical === 'INTEGER') {
    return 'SIGNED';
  }
  if (databaseType === 'sqlite' && (canonical === 'SIGNED' || canonical === 'UNSIGNED')) {
    return 'INTEGER';
  }
  return canonical;
}
