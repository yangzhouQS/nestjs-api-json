/**
 * 表达式安全策略：@column/@order/@group/@having 共用
 * - 子查询关键词黑名单（整词、大小写不敏感）即拒绝
 * - 括号深度不超过 2
 * - 函数名走白名单
 * - @raw 片段：字符白名单 + 禁止 ; -- /* 与 select/union
 */

import { errIllegalArgument } from '../protocol/error-codes';

/** 子查询与多语句关键词（整词匹配，大小写不敏感） */
const SUBQUERY_KEYWORDS = ['select', 'from', 'insert', 'update', 'delete', 'drop', 'union', 'join'];
const SUBQUERY_KEYWORD_RE = new RegExp(`\\b(?:${SUBQUERY_KEYWORDS.join('|')})\\b`, 'i');

/** @raw 片段禁止的整词关键词 */
const RAW_FORBIDDEN_RE = /\b(?:select|union)\b/i;

/** 函数白名单（小写） */
export const FUNCTION_WHITELIST: readonly string[] = [
  // 聚合
  'count', 'sum', 'max', 'min', 'avg', 'distinct',
  // 字符串与数值
  'length', 'left', 'right', 'abs', 'round', 'floor', 'ceil', 'upper', 'lower',
  'substr', 'substring', 'concat', 'coalesce', 'ifnull', 'nullif',
  // 时间
  'date', 'time', 'datetime', 'now', 'date_format',
  // JSON
  'json_contains', 'json_length', 'json_extract', 'json_contains_path', 'json_unquote',
  // 窗口
  'over', 'row_number', 'rank', 'dense_rank',
];

const FUNCTION_SET = new Set<string>(FUNCTION_WHITELIST);

const MAX_PAREN_DEPTH = 2;

const SAFE_CHARS_RE = /^[A-Za-z0-9_(),\s:'`*.\-+\/%><=!]*$/;
const RAW_FORBIDDEN_CHARS_RE = /;|--|\/\*/;

/** 表达式是否包含子查询关键词 */
export function hasSubqueryKeyword(expr: string): boolean {
  return SUBQUERY_KEYWORD_RE.test(expr);
}

/** 表达式最大括号深度 */
export function maxParenDepth(expr: string): number {
  let depth = 0;
  let max = 0;
  for (const ch of expr) {
    if (ch === '(') {
      depth++;
      if (depth > max) {
        max = depth;
      }
    } else if (ch === ')') {
      depth--;
    }
  }
  return max;
}

/** 表达式是否出现白名单外的函数名 */
export function hasUnknownFunction(expr: string): boolean {
  const calls = expr.match(/[A-Za-z_][A-Za-z0-9_]*\s*\(/g) ?? [];
  return calls.some((c) => !FUNCTION_SET.has(c.replace(/\s*\($/, '').toLowerCase()));
}

/** @raw 片段是否安全：字符白名单 + 禁止 ; -- /* 与 select/union */
export function isSafeRawFragment(fragment: string): boolean {
  if (typeof fragment !== 'string' || !SAFE_CHARS_RE.test(fragment)) {
    return false;
  }
  if (RAW_FORBIDDEN_CHARS_RE.test(fragment)) {
    return false;
  }
  return !RAW_FORBIDDEN_RE.test(fragment);
}

/** 表达式策略校验：子查询关键词 / 括号深度 / 函数白名单，违规抛 406 */
export function enforceExpressionPolicy(expr: string, directive: string): void {
  if (hasSubqueryKeyword(expr)) {
    throw errIllegalArgument(`${directive} 表达式不允许子查询关键词：${expr}`);
  }
  if (maxParenDepth(expr) > MAX_PAREN_DEPTH) {
    throw errIllegalArgument(`${directive} 表达式括号深度超过限制 ${MAX_PAREN_DEPTH}：${expr}`);
  }
  if (hasUnknownFunction(expr)) {
    throw errIllegalArgument(`${directive} 表达式函数不在白名单：${expr}`);
  }
}
