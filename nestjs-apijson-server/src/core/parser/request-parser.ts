/**
 * APIJSON 请求解析器
 * 将官方格式的请求 JSON 解析为 TableSpec 列表：
 * - 顶层表对象 / Table[] / [] 数组包装
 * - 嵌套子表（对象值）与子数组（[] 内层）
 * - 条件运算符提取（operator-registry）、引用赋值提取（key@）
 * - @column/@order/@group/@having/@combine/@raw/@cast/@null/@json/@string/@trim 指令
 * - count/page/query/compat 分页语义
 */

import { ParserLimits, RequestMethod, resolveTableMethod } from '../protocol/request-method';
import { errIllegalArgument, errOutOfRange, errConditionError } from '../protocol/error-codes';
import { GlobalKeys, inheritGlobalKeys, isValidRole } from '../protocol/global-keys';
import { ConditionSpec, isSafeColumnName, parseConditionKey, parseSubqueryValue } from '../sql/operator-registry';
import { parseColumnString, parseOrderString, parseGroupString, parseHavingString } from '../sql/column-parser';
import { validateCastType } from '../sql/cast-types';
import { parseJoinString } from '../sql/join-translator';
import { parseCombineExpression } from '../sql/combine-parser';
import { TableSpec, ParsedRequest, createEmptyTableSpec } from './table-spec';

const CONFIG_KEYS = new Set(['count', 'page', 'query', 'compat', 'join', 'range', 'from', 'total']);

function isTableLikeKey(key: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key);
}

function looksLikeTableConfig(value: Record<string, any>): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value);
  if (keys.length === 0) {
    return true;
  }
  return keys.every(
    (k) =>
      k.startsWith('@') ||
      k === 'count' ||
      k === 'page' ||
      k === 'query' ||
      k === 'compat' ||
      k === 'join' ||
      k.endsWith('@') ||
      isTableLikeKey(k),
  );
}

export function parseRequest(
  request: Record<string, any>,
  endpointMethod: RequestMethod,
  globals: GlobalKeys,
): ParsedRequest {
  const tables: TableSpec[] = [];

  for (const [key, value] of Object.entries(request)) {
    if (key === '[]') {
      tables.push(parseArrayWrapper(key, value ?? {}, endpointMethod, globals, 0));
      continue;
    }
    if (key.endsWith('[]')) {
      const name = key.slice(0, -2);
      if (Array.isArray(value)) {
        // 写操作批量：Table[]: [row1, row2]
        tables.push(parseTable(name, key, {}, value, endpointMethod, globals, `/`, true, 0));
      } else {
        const inner = extractInnerTableConfig(name, value ?? {});
        tables.push(parseTable(name, key, inner.config, undefined, endpointMethod, globals, `/`, true, 0));
      }
      continue;
    }
    if (isTableLikeKey(key) && (typeof value === 'object' || Array.isArray(value))) {
      const isArray = Array.isArray(value);
      tables.push(parseTable(key, key, isArray ? {} : value ?? {}, isArray ? value : undefined, endpointMethod, globals, `/`, false, 0));
      continue;
    }
    // 其余顶层未知键：tag/version 等已在全局提取，忽略或告警
  }

  return {
    tables,
    original: request,
    explain: globals.explain,
    format: globals.format,
    version: globals.version,
    tag: globals.tag,
  };
}

/** "[]" 包装：{"[]": {"User": {...}, "count": 10}} */
function parseArrayWrapper(
  key: string,
  value: Record<string, any>,
  endpointMethod: RequestMethod,
  globals: GlobalKeys,
  depth: number,
): TableSpec {
  const tableKeys = Object.keys(value).filter((k) => isTableLikeKey(k) && typeof value[k] === 'object' && value[k] !== null && !Array.isArray(value[k]));
  if (tableKeys.length === 0) {
    throw errIllegalArgument('[] 数组包装内必须包含至少一个表对象');
  }
  if (tableKeys.length > 1) {
    // 多表数组项：主表 + 其余表需要 @join 或引用，当前版本限制为单主表
    throw errIllegalArgument('[] 内多表数组项暂不支持，请使用 @join 或引用赋值');
  }
  const name = tableKeys[0];
  const innerConfig = { ...value[name] };
  // [] 层的 count/page/query/compat/join 作用于内层表
  for (const ck of ['count', 'page', 'query', 'compat', 'join']) {
    if (value[ck] !== undefined && innerConfig[ck] === undefined) {
      innerConfig[ck] = value[ck];
    }
  }
  return parseTable(name, key, innerConfig, undefined, endpointMethod, globals, `/`, true, depth);
}

/** "User[]": {"User": {...}} 内层表提取 */
function extractInnerTableConfig(name: string, value: Record<string, any>): { config: Record<string, any> } {
  const tableKeys = Object.keys(value).filter((k) => k === name && typeof value[k] === 'object' && value[k] !== null);
  if (tableKeys.length > 0) {
    const config = { ...value[name] };
    for (const ck of ['count', 'page', 'query', 'compat', 'join']) {
      if (value[ck] !== undefined && config[ck] === undefined) {
        config[ck] = value[ck];
      }
    }
    return { config };
  }
  return { config: value };
}

function parseTable(
  name: string,
  responseKey: string,
  config: Record<string, any>,
  batchData: Record<string, any>[] | undefined,
  endpointMethod: RequestMethod,
  globals: GlobalKeys,
  parentPath: string,
  isArray: boolean,
  depth: number,
): TableSpec {
  if (depth > ParserLimits.MAX_QUERY_DEPTH) {
    throw errOutOfRange(`查询深度超过限制 ${ParserLimits.MAX_QUERY_DEPTH}`);
  }

  const inherited = { ...config };
  inheritGlobalKeys(inherited, globals);

  const method = resolveTableMethod(inherited, isArray ? asArrayMethod(endpointMethod) : endpointMethod);
  const path = `${parentPath}${parentPath.endsWith('/') ? '' : '/'}${responseKey}`;

  const spec = createEmptyTableSpec({
    name,
    responseKey,
    path,
    isArray: isArray || method === RequestMethod.GETS || method === RequestMethod.HEADS,
    method,
  });

  applyDirectives(spec, inherited, method);
  applyPagination(spec, inherited);

  if (batchData !== undefined) {
    spec.data = batchData;
    spec.isArray = true;
    for (const row of batchData) {
      collectDataReferences(spec, row);
    }
  } else {
    for (const [key, value] of Object.entries(inherited)) {
      applyMember(spec, key, value, method, endpointMethod, globals, depth);
    }
  }

  if (method === RequestMethod.GET) {
    spec.count = 1;
  }

  applyCombine(spec, inherited);

  if (spec.role !== undefined && !isValidRole(spec.role)) {
    throw errIllegalArgument(`@role 角色不合法：${spec.role}`);
  }

  return spec;
}

function asArrayMethod(method: RequestMethod): RequestMethod {
  switch (method) {
    case RequestMethod.GET:
      return RequestMethod.GETS;
    case RequestMethod.HEAD:
      return RequestMethod.HEADS;
    default:
      return method;
  }
}

function applyDirectives(spec: TableSpec, config: Record<string, any>, _method: RequestMethod): void {
  spec.role = config['@role'];
  spec.database = config['@database'];
  spec.schema = config['@schema'];
  spec.datasource = config['@datasource'];
  spec.explain = config['@explain'] === true || config['@explain'] === 'true';
  spec.cache = config['@cache'];

  spec.columns = parseColumnString(config['@column'] ?? config['columns']);
  spec.order = parseOrderString(config['@order'] ?? config['order']);
  spec.group = parseGroupString(config['@group'] ?? config['group']);
  spec.havingAnd = config['@having&'] !== undefined;
  const havingValue = config['@having&'] !== undefined ? config['@having&'] : config['@having'];
  spec.having = parseHavingString(havingValue);
  spec.combineExpression = typeof config['@combine'] === 'string' ? config['@combine'] : undefined;

  const raw = config['@raw'];
  if (raw !== undefined) {
    const items = Array.isArray(raw) ? raw : String(raw).split(',').map((s) => s.trim()).filter(Boolean);
    items.forEach((i) => spec.rawKeys.add(String(i)));
  }

  const cast = config['@cast'];
  if (cast !== null && typeof cast === 'object' && !Array.isArray(cast)) {
    const canonical: Record<string, string> = {};
    for (const [column, type] of Object.entries(cast)) {
      canonical[column] = validateCastType(String(type));
    }
    spec.castMap = canonical;
  }

  for (const nullKey of ['@null', 'nullColumns']) {
    const nulls = config[nullKey];
    const names = Array.isArray(nulls)
      ? nulls.map(String)
      : typeof nulls === 'string'
        ? nulls.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    // 置空列名会被拼进 INSERT/UPDATE 的标识符位置，必须与普通字段名走同一套白名单
    for (const name of names) {
      if (!isSafeColumnName(name)) {
        throw errIllegalArgument(`@null 列名不合法：${name}`);
      }
      spec.nullColumns.add(name);
    }
  }

  const jsonCols = config['@json'];
  if (Array.isArray(jsonCols)) {
    jsonCols.forEach((c) => spec.jsonColumns.add(String(c)));
  } else if (typeof jsonCols === 'string') {
    jsonCols.split(',').map((s) => s.trim()).filter(Boolean).forEach((c) => spec.jsonColumns.add(c));
  }
  const strCols = config['@string'];
  if (Array.isArray(strCols)) {
    strCols.forEach((c) => spec.stringColumns.add(String(c)));
  }
  const trimCols = config['@trim'];
  if (Array.isArray(trimCols)) {
    trimCols.forEach((c) => spec.trimColumns.add(String(c)));
  }

  spec.joins = parseJoinString(config['@join'] ?? config['join']);
}

function applyPagination(spec: TableSpec, config: Record<string, any>): void {
  const countValue = config['count'] ?? config['@count'];
  if (countValue !== undefined) {
    const n = Number(countValue);
    if (Number.isNaN(n) || n < 0 || n > ParserLimits.MAX_QUERY_COUNT) {
      throw errOutOfRange(`count 必须在 0-${ParserLimits.MAX_QUERY_COUNT} 之间`);
    }
    spec.count = n;
  } else if (spec.method === RequestMethod.GET) {
    spec.count = 1;
  } else {
    spec.count = ParserLimits.DEFAULT_QUERY_COUNT;
  }

  const pageValue = config['page'] ?? config['@page'];
  if (pageValue !== undefined) {
    const p = Number(pageValue);
    if (Number.isNaN(p) || p < 0 || p > ParserLimits.MAX_QUERY_PAGE) {
      throw errOutOfRange(`page 必须在 0-${ParserLimits.MAX_QUERY_PAGE} 之间`);
    }
    spec.page = p;
  }

  const queryValue = config['query'];
  if (queryValue !== undefined) {
    const q = Number(queryValue);
    spec.query = (q === 0 || q === 1 || q === 2 ? q : 2) as 0 | 1 | 2;
  }

  spec.compat = config['compat'] === true || config['compat'] === 'true' || config['compat'] === 1;
}

function applyMember(
  spec: TableSpec,
  key: string,
  value: any,
  method: RequestMethod,
  endpointMethod: RequestMethod,
  globals: GlobalKeys,
  depth: number,
): void {
  if (key.startsWith('@') || CONFIG_KEYS.has(key)) {
    return;
  }

  // 写操作：数据与条件分离
  if (isUpdateMethod(method)) {
    if (method === RequestMethod.POST) {
      if (key.endsWith('@')) {
        const column = key.slice(0, -1);
        ensureData(spec);
        spec.dataReferences.push({ column, path: String(value), array: String(value).startsWith('[]') });
        // 占位 null：使 NECESSARY 校验可见，执行期由前序结果替换
        (spec.data as Record<string, any>)[column] = null;
        return;
      }
      if (hasOperatorSuffix(key)) {
        throw errConditionError(`POST 新增不支持条件运算符 key：${key}`);
      }
      ensureData(spec);
      (spec.data as Record<string, any>)[key] = value;
      return;
    }
    if (method === RequestMethod.PUT) {
      if (key === 'id' || hasOperatorSuffix(key)) {
        registerCondition(spec, parseConditionKey(key, value));
      } else {
        ensureData(spec);
        (spec.data as Record<string, any>)[key] = value;
      }
      return;
    }
    // DELETE：全部进条件
    registerCondition(spec, parseConditionKey(key, value));
    return;
  }

  // 查询：引用赋值
  if (key.endsWith('@')) {
    registerCondition(spec, parseConditionKey(key, value));
    return;
  }

  // 查询：嵌套子表 / 子数组
  if (
    (isTableLikeKey(key) || key === '[]') &&
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !hasSubqueryMarker(value) &&
    looksLikeTableConfig(value)
  ) {
    const childName = key === '[]' ? detectChildTable(value) : key;
    if (childName) {
      const childConfig = key === '[]' ? value[childName] : value;
      const child = parseTable(
        childName,
        key,
        { ...childConfig },
        undefined,
        asArrayMethod(endpointMethod),
        globals,
        spec.path,
        true,
        depth + 1,
      );
      spec.children.push(child);
      return;
    }
  }

  // 查询：子查询值（{from: ...}）
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && hasSubqueryMarker(value)) {
    const subquery = parseSubqueryValue(value);
    if (subquery) {
      spec.subqueries.set(key, subquery);
      spec.conditions.push({
        rawKey: key,
        column: key.endsWith('{}') ? key.slice(0, -2) : key,
        operator: 'range',
        value,
        negate: false,
        subquery,
      });
    }
    return;
  }

  // 查询：普通条件
  registerCondition(spec, parseConditionKey(key, value));
}

/** 登记条件：带子查询的条件同步写入 spec.subqueries（读、写请求走同一入口，避免写路径漏登记） */
function registerCondition(spec: TableSpec, condition: ConditionSpec | null): void {
  if (!condition) {
    return;
  }
  if (condition.subquery) {
    spec.subqueries.set(condition.rawKey, condition.subquery);
  }
  spec.conditions.push(condition);
}

function hasSubqueryMarker(value: Record<string, any>): boolean {
  return value.from !== undefined || value['@from'] !== undefined;
}

function ensureData(spec: TableSpec): void {
  if (spec.data === undefined) {
    spec.data = {};
  }
}

function collectDataReferences(spec: TableSpec, row: Record<string, any>): void {
  for (const [key, value] of Object.entries(row)) {
    if (key.endsWith('@')) {
      const column = key.slice(0, -1);
      spec.dataReferences.push({ column, path: String(value), array: String(value).startsWith('[]') });
      delete row[key];
      row[column] = null;
    }
  }
}

function hasOperatorSuffix(key: string): boolean {
  return /(\$|~|%|\{\}|\}\{|<>|>=|<=|>|<|!|@|\[|\{)$/.test(key);
}

function detectChildTable(value: Record<string, any>): string | null {
  const tableKeys = Object.keys(value).filter((k) => isTableLikeKey(k) && typeof value[k] === 'object' && value[k] !== null && !Array.isArray(value[k]));
  return tableKeys.length === 1 ? tableKeys[0] : null;
}

function isUpdateMethod(method: RequestMethod): boolean {
  return method === RequestMethod.POST || method === RequestMethod.PUT || method === RequestMethod.DELETE;
}

function applyCombine(spec: TableSpec, config: Record<string, any>): void {
  const expr = spec.combineExpression;
  if (!expr) {
    return;
  }
  const parsed = parseCombineExpression(expr);
  if (parsed.root) {
    spec.combineNode = parsed.root;
    const conditionKeys = new Set(spec.conditions.map((c) => c.rawKey));
    const missing = [...parsed.usedKeys].filter((k) => !conditionKeys.has(k));
    if (missing.length > 0 && !ParserLimits.ALLOW_MISSING_KEY_4_COMBINE) {
      throw errConditionError(`@combine 引用了不存在的条件 key：${missing.join(', ')}`);
    }
  }
}
