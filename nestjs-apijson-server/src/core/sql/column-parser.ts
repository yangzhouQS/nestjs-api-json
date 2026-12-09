/**
 * @column / @order / @group / @having 表达式解析
 * 对齐官方语义：别名 col:alias、函数 fun(arg0)、聚合 COUNT(id):total、
 * DISTINCT、窗口函数 fun() OVER(...)、跨表引用列 Table/col
 */

import { errIllegalArgument } from '../protocol/error-codes';
import { isSafeExpression } from './operator-registry';

export interface ColumnItem {
  /** 表达式（列名/函数/引用列，已校验安全） */
  expression: string;
  /** 别名（col:alias 的 alias 部分） */
  alias?: string;
  raw: string;
}

const WINDOW_RE = /^[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)\s+OVER\s*\([^()]*\)$/i;
const FUNC_RE = /^[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)$/;
const QUALIFIED_COL_RE = /^[A-Za-z_][A-Za-z0-9_]*[.][A-Za-z_*][A-Za-z0-9_]*$/;
const PLAIN_COL_RE = /^[A-Za-z_*][A-Za-z0-9_]*$/;

export function validateColumnExpression(expr: string): string {
  const trimmed = expr.trim();
  if (!trimmed) {
    throw errIllegalArgument('@column 存在空表达式');
  }
  if (trimmed === '*') {
    return trimmed;
  }
  if (PLAIN_COL_RE.test(trimmed) || QUALIFIED_COL_RE.test(trimmed) || FUNC_RE.test(trimmed) || WINDOW_RE.test(trimmed)) {
    if (!isSafeExpression(trimmed)) {
      throw errIllegalArgument(`@column 表达式不合法：${trimmed}`);
    }
    return trimmed;
  }
  // DISTINCT 前缀、含空格的函数参数等：走严格白名单再校验
  if (!isSafeExpression(trimmed)) {
    throw errIllegalArgument(`@column 表达式不合法：${trimmed}`);
  }
  return trimmed;
}

/** 解析 @column 字符串（逗号分隔），支持别名与函数 */
export function parseColumnString(columnValue: string | string[] | undefined): ColumnItem[] {
  if (columnValue === undefined || columnValue === null || columnValue === '') {
    return [{ expression: '*', raw: '*' }];
  }
  const parts = Array.isArray(columnValue)
    ? columnValue.map(String)
    : splitTopLevel(String(columnValue));
  if (parts.length === 0) {
    return [{ expression: '*', raw: '*' }];
  }
  return parts.map((raw) => {
    const item = raw.trim();
    const aliasIdx = findAliasSeparator(item);
    if (aliasIdx > 0) {
      const expression = validateColumnExpression(item.slice(0, aliasIdx));
      const alias = item.slice(aliasIdx + 1).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) {
        throw errIllegalArgument(`@column 别名不合法：${alias}`);
      }
      return { expression, alias, raw: item };
    }
    return { expression: validateColumnExpression(item), raw: item };
  });
}

/** 顶层冒号定位（括号内的冒号忽略，如 left(date,4):year） */
function findAliasSeparator(item: string): number {
  let depth = 0;
  let inQuote = false;
  for (let i = 0; i < item.length; i++) {
    const ch = item[i];
    if (ch === "'" || ch === '`') {
      inQuote = !inQuote;
    } else if (!inQuote && (ch === '(' )) {
      depth++;
    } else if (!inQuote && ch === ')') {
      depth--;
    } else if (!inQuote && depth === 0 && ch === ':') {
      return i;
    }
  }
  return -1;
}

/** 顶层逗号切分（括号/引号内忽略） */
function splitTopLevel(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuote = false;
  let current = '';
  for (const ch of input) {
    if (ch === "'" || ch === '`') {
      inQuote = !inQuote;
      current += ch;
    } else if (!inQuote && ch === '(') {
      depth++;
      current += ch;
    } else if (!inQuote && ch === ')') {
      depth--;
      current += ch;
    } else if (!inQuote && depth === 0 && ch === ',') {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim() !== '') {
    parts.push(current);
  }
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

export interface OrderItem {
  expression: string;
  direction: 'ASC' | 'DESC';
}

/** 解析 @order："id+,name-,date+" 或 "fun(x)-" */
export function parseOrderString(orderValue: string | string[] | undefined): OrderItem[] {
  if (!orderValue) {
    return [];
  }
  const parts = Array.isArray(orderValue) ? orderValue.map(String) : splitTopLevel(String(orderValue));
  return parts.map((raw) => {
    let item = raw.trim();
    let direction: 'ASC' | 'DESC' = 'ASC';
    if (item.endsWith('+')) {
      direction = 'ASC';
      item = item.slice(0, -1).trim();
    } else if (item.endsWith('-')) {
      direction = 'DESC';
      item = item.slice(0, -1).trim();
    }
    return { expression: validateColumnExpression(item), direction };
  });
}

/** 解析 @group（多列/函数） */
export function parseGroupString(groupValue: string | string[] | undefined): string[] {
  if (!groupValue) {
    return [];
  }
  const parts = Array.isArray(groupValue) ? groupValue.map(String) : splitTopLevel(String(groupValue));
  return parts.map((p) => validateColumnExpression(p));
}

export interface HavingExpression {
  /** 完整安全表达式，如 COUNT(id) > 5（值内联，需通过安全校验） */
  expression: string;
}

/** 解析 @having / @having&：字符串表达式或对象条件 */
export function parseHavingString(havingValue: any): HavingExpression[] {
  if (!havingValue) {
    return [];
  }
  const expressions: HavingExpression[] = [];
  if (typeof havingValue === 'string') {
    for (const part of splitTopLevel(havingValue)) {
      const expr = part.trim();
      if (expr) {
        if (!isSafeExpression(expr)) {
          throw errIllegalArgument(`@having 表达式不合法：${expr}`);
        }
        expressions.push({ expression: expr });
      }
    }
    return expressions;
  }
  if (Array.isArray(havingValue)) {
    for (const part of havingValue) {
      if (typeof part === 'string' && part.trim()) {
        if (!isSafeExpression(part.trim())) {
          throw errIllegalArgument(`@having 表达式不合法：${part}`);
        }
        expressions.push({ expression: part.trim() });
      }
    }
    return expressions;
  }
  return expressions;
}
