/**
 * APIJSON 官方条件运算符注册表
 * 对齐 java-APIJSON AbstractSQLConfig.getWhereItem（L3950-4028）的后缀匹配优先级与语义
 *
 * 匹配优先级（官方顺序，修复旧版 !~ 先于 ~ 的 bug）：
 *   1 key$     多列/单列模糊搜索（value 可含 % 通配）
 *   2 key*~    正则取反   3 key~ 正则匹配
 *   4 key!%    NOT BETWEEN  5 key% BETWEEN
 *   6 key!{}   NOT IN/取反范围   7 key{} IN/范围/子查询（值支持 & | ! 逻辑）
 *   8 key}{    JSON 路径存在
 *   9 key!<>   NOT CONTAIN  10 key<> JSON 数组包含
 *   11-14 key>= key<= key> key< 比较
 *   15 key!    取反等值 / 取反 IS NULL
 *   16 key@ / key{}@  引用赋值（解析期提取，不进 SQL）
 *   default    等值（配合 @null 支持 IS NULL）
 *
 * 列名函数后缀（可与其他运算符后缀叠加，官方 gainKey 语义）：
 *   key[   -> LENGTH(key)
 *   key{   -> JSON_LENGTH(key)
 */

import { errConditionError, errIllegalArgument } from '../protocol/error-codes';
import { castTypeForDialect } from './cast-types';
import { isSafeRawFragment } from './expression-policy';

export type SqlParam = any;

export interface ReferenceParam {
  _reference: string;
  _refArray?: boolean;
}

export function isReferenceParam(v: any): v is ReferenceParam {
  return v !== null && typeof v === 'object' && typeof v._reference === 'string';
}

export interface SubquerySpec {
  table: string;
  columns?: string[];
  where: Record<string, any>;
  range?: 'ALL' | 'ANY';
  limit?: number;
}

export interface ConditionSpec {
  /** 原始 key（combine 引用依据） */
  rawKey: string;
  /** 剥离运算符后缀后的列名（可含 [ { 函数后缀） */
  column: string;
  operator: string;
  value: any;
  negate: boolean;
  /** 值内逻辑前缀（{} 场景） */
  logic?: '&' | '|' | '!';
  /** 引用赋值路径 */
  reference?: { path: string; array: boolean };
  /** 子查询 */
  subquery?: SubquerySpec;
}

export interface BuildContext {
  quote: string;
  alias?: string;
  /** @raw 白名单 key */
  rawKeys?: Set<string>;
  /** @cast 类型映射 */
  castMap?: Record<string, string>;
  /** @null 允许 NULL 的列 */
  nullColumns?: Set<string>;
  /** 数据库方言（sqlite/mysql），@cast 拼接时做类型映射 */
  databaseType?: string;
  /** 子查询 SQL 构建回调（避免循环依赖，由 builder 注入） */
  buildSubquery?: (spec: SubquerySpec) => { sql: string; params: SqlParam[] };
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SAFE_EXPR_RE = /^[A-Za-z0-9_(),\s:'`*.\-+\/%><=!]*$/;

export function isSafeColumnName(name: string): boolean {
  return NAME_RE.test(name);
}

export function isSafeExpression(expr: string): boolean {
  return SAFE_EXPR_RE.test(expr) && !expr.includes(';') && !expr.includes('--') && !expr.includes('/*');
}

interface OperatorMatch {
  operator: string;
  suffix: string;
  negate: boolean;
}

const OPERATOR_SUFFIXES: OperatorMatch[] = [
  { operator: 'search', suffix: '$', negate: false },
  { operator: 'regexp', suffix: '*~', negate: true },
  { operator: 'regexp', suffix: '~', negate: false },
  { operator: 'between', suffix: '!%', negate: true },
  { operator: 'between', suffix: '%', negate: false },
  { operator: 'range', suffix: '!{}', negate: true },
  { operator: 'range', suffix: '{}', negate: false },
  { operator: 'exists', suffix: '}{', negate: false },
  { operator: 'exists', suffix: '!}{', negate: true },
  { operator: 'contain', suffix: '!<>', negate: true },
  { operator: 'contain', suffix: '<>', negate: false },
  { operator: 'gte', suffix: '>=', negate: false },
  { operator: 'lte', suffix: '<=', negate: false },
  { operator: 'gt', suffix: '>', negate: false },
  { operator: 'lt', suffix: '<', negate: false },
];

/** 非指令、非数组配置键的条件键解析（含引用提取） */
export function parseConditionKey(rawKey: string, value: any): ConditionSpec | null {
  if (rawKey.startsWith('@') || rawKey === 'count' || rawKey === 'page' || rawKey === 'query' || rawKey === 'compat' || rawKey === 'join' || rawKey === 'range' || rawKey === 'from') {
    return null;
  }

  // 引用赋值优先：key{}@ -> IN 引用数组；key@ -> 等值引用
  if (rawKey.endsWith('@')) {
    const isInRef = rawKey.endsWith('{}@');
    const column = isInRef ? rawKey.slice(0, -3) : rawKey.slice(0, -1);
    return {
      rawKey,
      column,
      operator: isInRef ? 'refIn' : 'refEq',
      value,
      negate: false,
      reference: { path: String(value), array: isInRef || String(value).startsWith('[]') },
    };
  }

  for (const { operator, suffix, negate } of OPERATOR_SUFFIXES) {
    if (rawKey.endsWith(suffix)) {
      const column = rawKey.slice(0, rawKey.length - suffix.length);
      const spec: ConditionSpec = { rawKey, column, operator, value, negate };
      if (operator === 'range' && value !== null && typeof value === 'object' && !Array.isArray(value)
        && (value.from !== undefined || value.range !== undefined)) {
        spec.subquery = parseSubqueryValue(value);
        if (spec.subquery) {
          spec.value = undefined;
        }
      }
      return spec;
    }
  }

  // key! 取反等值
  if (rawKey.endsWith('!')) {
    return { rawKey, column: rawKey.slice(0, -1), operator: 'equal', value, negate: true };
  }

  return { rawKey, column: rawKey, operator: 'equal', value, negate: false };
}

/** 解析子查询值（{from: ...} 对象）：提取表/条件/投影列/范围语义；表名与列名都进入 SQL 标识符位置，必须过白名单 */
export function parseSubqueryValue(value: any): SubquerySpec | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const from = value.from ?? value['@from'];
  if (typeof from !== 'string') {
    return null;
  }
  if (!isSafeColumnName(from)) {
    throw errIllegalArgument(`子查询表名不合法：${from}`);
  }
  const where: Record<string, any> = { ...value };
  delete where.from;
  delete where['@from'];
  delete where.range;
  const rawColumns = where['@column'];
  const columns = Array.isArray(rawColumns)
    ? rawColumns.map((column) => String(column).trim()).filter(Boolean)
    : typeof rawColumns === 'string'
      ? rawColumns.split(',').map((column) => column.trim()).filter(Boolean)
      : undefined;
  delete where['@column'];
  for (const column of columns ?? []) {
    if (!isSafeColumnName(column)) {
      throw errIllegalArgument(`子查询列名不合法：${column}`);
    }
  }
  return {
    table: from,
    where,
    range: value.range === 'ANY' ? 'ANY' : 'ALL',
    columns,
  };
}

/** 生成带函数后缀的安全列引用：name[ -> LENGTH(name)；name{ -> JSON_LENGTH(name)；Table.col 跨表列 */
export function buildColumnRef(column: string, ctx: BuildContext): string {
  const q = ctx.quote;
  let expr = column;
  let lenFun = '';
  if (expr.endsWith('[')) {
    lenFun = 'LENGTH';
    expr = expr.slice(0, -1);
  } else if (expr.endsWith('{')) {
    lenFun = 'JSON_LENGTH';
    expr = expr.slice(0, -1);
  }
  // 跨表限定列 Table.col：JOIN 场景官方语法
  const qualified = expr.match(/^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/);
  if (qualified) {
    const ref = `${q}${qualified[1]}${q}.${q}${qualified[2]}${q}`;
    return lenFun ? `${lenFun}(${ref})` : ref;
  }
  if (!isSafeColumnName(expr)) {
    throw errIllegalArgument(`条件列名不合法：${expr}`);
  }
  const prefix = ctx.alias ? `${q}${ctx.alias}${q}.` : '';
  const ref = `${prefix}${q}${expr}${q}`;
  return lenFun ? `${lenFun}(${ref})` : ref;
}

function castParamPlaceholder(column: string, ctx: BuildContext): string {
  const type = ctx.castMap?.[column];
  return type ? `CAST(? AS ${castTypeForDialect(type, ctx.databaseType)})` : '?';
}

/** 单条件 SQL 生成入口 */
export function buildConditionSQL(spec: ConditionSpec, ctx: BuildContext): { sql: string; params: SqlParam[] } {
  const params: SqlParam[] = [];
  const col = buildColumnRef(spec.column, ctx);
  const rawAllowed = ctx.rawKeys?.has(spec.rawKey);

  const wrapRaw = (fragment: string): string => {
    if (rawAllowed && typeof spec.value === 'string') {
      if (!isSafeRawFragment(spec.value)) {
        throw errIllegalArgument(`@raw 片段不合法：${spec.value}`);
      }
      return `${col} ${fragment ? fragment + ' ' : ''}${spec.value}`;
    }
    return null as any;
  };

  switch (spec.operator) {
    case 'search': {
      const v = String(spec.value ?? '');
      const like = v.includes('%') || v.includes('_') ? v : `%${v}%`;
      params.push(like);
      return { sql: `${col} ${spec.negate ? 'NOT ' : ''}LIKE ?`, params };
    }
    case 'regexp': {
      params.push(String(spec.value ?? ''));
      return { sql: `${col} ${spec.negate ? 'NOT ' : ''}REGEXP ?`, params };
    }
    case 'between': {
      const pair = normalizeBetweenValue(spec.value);
      params.push(pair[0], pair[1]);
      return { sql: `${col} ${spec.negate ? 'NOT ' : ''}BETWEEN ? AND ?`, params };
    }
    case 'range': {
      if (spec.subquery && ctx.buildSubquery) {
        const sub = ctx.buildSubquery(spec.subquery);
        params.push(...sub.params);
        return { sql: `${col} ${spec.negate ? 'NOT ' : ''}IN (${sub.sql})`, params };
      }
      return buildRangeSQL(spec, col, params, ctx);
    }
    case 'exists': {
      const paths = Array.isArray(spec.value) ? spec.value.map(String) : [String(spec.value ?? '')];
      const placeholders = paths.map((p) => {
        params.push(toMysqlJsonPath(p));
        return '?';
      });
      return {
        sql: `${spec.negate ? 'NOT ' : ''}JSON_CONTAINS_PATH(${col}, 'one', ${placeholders.join(', ')})`,
        params,
      };
    }
    case 'contain': {
      const values = Array.isArray(spec.value) ? spec.value : [spec.value];
      const placeholders = values.map((v) => {
        params.push(JSON.stringify(v));
        return '?';
      });
      return {
        sql: `${spec.negate ? 'NOT ' : ''}JSON_CONTAINS(${buildColumnRef(spec.column, ctx)}, ${placeholders.join(', ')})`,
        params,
      };
    }
    case 'gte':
    case 'lte':
    case 'gt':
    case 'lt': {
      const raw = wrapRaw(opSymbol(spec.operator));
      if (raw) {
        return { sql: raw, params };
      }
      const op = opSymbol(spec.operator);
      params.push(spec.value);
      return { sql: `${col} ${op} ?`, params };
    }
    case 'refEq':
    case 'refIn': {
      const placeholder = castParamPlaceholder(spec.column, ctx);
      // 引用占位参数：执行器在前序表完成后解析替换
      const param = spec.reference ? ({ _reference: spec.reference.path } as SqlParam) : spec.value;
      if (spec.operator === 'refEq') {
        params.push(param);
        return { sql: `${col} = ${placeholder}`, params };
      }
      params.push(param);
      return { sql: `${col} IN (${placeholder})`, params };
    }
    case 'equal':
    default: {
      if (spec.value === null) {
        return { sql: `${col} ${spec.negate ? 'IS NOT NULL' : 'IS NULL'}`, params };
      }
      const raw = wrapRaw(spec.negate ? '!=' : '=');
      if (raw) {
        return { sql: raw, params };
      }
      params.push(spec.value);
      return { sql: `${col} ${spec.negate ? '!=' : '='} ${castParamPlaceholder(spec.column, ctx)}`, params };
    }
  }
}

function opSymbol(operator: string): string {
  switch (operator) {
    case 'gte': return '>=';
    case 'lte': return '<=';
    case 'gt': return '>';
    case 'lt': return '<';
    default: return '=';
  }
}

function normalizeBetweenValue(value: any): [any, any] {
  if (Array.isArray(value)) {
    if (value.length !== 2) {
      throw errIllegalArgument('BETWEEN 条件值必须为 [min, max]');
    }
    return [value[0], value[1]];
  }
  if (typeof value === 'string' && value.includes(',')) {
    const parts = value.split(',');
    return [parts[0].trim(), parts[1].trim()];
  }
  throw errIllegalArgument('% 运算符的值必须为 [min, max] 数组或 "min,max" 字符串');
}

/**
 * 生成 MySQL 与 SQLite 都合法的 JSON 路径：
 * - 数字键段按数组下标书写（$.0 -> $[0]，MySQL 不接受 $.0）
 * - 名字键段加双引号（$."name"），避免连字符、空格、保留字导致路径非法
 */
export function toMysqlJsonPath(rawPath: string): string {
  const text = String(rawPath ?? '').trim();
  if (text.startsWith('$')) {
    return text.replace(/\.\d+(?=$|[.\[])/g, (match) => `[${match.slice(1)}]`);
  }
  const segments = text.split('.').map((segment) => segment.trim()).filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return '$';
  }
  return `$${segments
    .map((segment) => (/^\d+$/.test(segment) ? `[${segment}]` : `."${segment.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`))
    .join('')}`;
}

/**
 * {} 范围运算符：
 * - 纯值数组 -> IN(...)
 * - 比较字符串（">=100"）按比较处理，支持 & | ! 逻辑前缀
 */
function buildRangeSQL(spec: ConditionSpec, col: string, params: SqlParam[], _ctx: BuildContext): { sql: string; params: SqlParam[] } {
  const negateAll = spec.negate;
  const items = Array.isArray(spec.value) ? spec.value : [spec.value];

  const isPure = items.every(
    (i) => typeof i !== 'string' || !/^(>=|<=|!=|>|<|=|!|&|\|)/.test(String(i).trim()),
  );

  if (isPure) {
    // 空集合：MySQL 不接受 IN ()，统一降级为恒假（取反时恒真）表达式
    if (items.length === 0) {
      return { sql: negateAll ? '1 = 1' : '1 = 0', params };
    }
    const placeholders = items.map((v) => {
      params.push(v);
      return '?';
    });
    return { sql: `${col} ${negateAll ? 'NOT ' : ''}IN (${placeholders.join(', ')})`, params };
  }

  const parts: { logic: '&' | '|'; sql: string }[] = [];
  for (const item of items) {
    let expr = String(item).trim();
    let negateItem = false;
    let logic: '&' | '|' = '&';
    if (expr.startsWith('!')) {
      negateItem = true;
      expr = expr.slice(1).trim();
    } else if (expr.startsWith('|')) {
      logic = '|';
      expr = expr.slice(1).trim();
    } else if (expr.startsWith('&')) {
      expr = expr.slice(1).trim();
    }

    const m = expr.match(/^(>=|<=|!=|>|<|=)\s*(.+)$/);
    let sql: string;
    if (m) {
      params.push(coerce(m[2]));
      sql = `${col} ${m[1]} ?`;
    } else {
      params.push(coerce(expr));
      sql = `${col} ${negateItem ? '!=' : '='} ?`;
      negateItem = false;
    }
    if (negateItem) {
      sql = `NOT (${sql})`;
    }
    parts.push({ logic, sql });
  }

  let joined = parts[0].sql;
  for (let i = 1; i < parts.length; i++) {
    joined += ` ${parts[i].logic === '|' ? 'OR' : 'AND'} ${parts[i].sql}`;
  }
  return { sql: negateAll ? `NOT (${joined})` : `(${joined})`, params };
}

function coerce(raw: string): any {
  if (/^-?\d+(\.\d+)?$/.test(raw)) {
    return Number(raw);
  }
  if (raw === 'true' || raw === 'false') {
    return raw === 'true';
  }
  return raw;
}
