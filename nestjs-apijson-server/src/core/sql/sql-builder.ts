/**
 * SQL 构建器：TableSpec -> 参数化 MySQL SQL
 * 覆盖：SELECT / COUNT(HEAD) / INSERT / UPDATE(含假删转译由验证层标记) / DELETE
 * 引用参数以 {_reference: path} 占位，由执行器在前序结果解析后替换
 */

import { RequestMethod } from '../protocol/request-method';
import { errConditionError, errIllegalArgument } from '../protocol/error-codes';
import { TableSpec } from '../parser/table-spec';
import {
  buildConditionSQL,
  BuildContext,
  isReferenceParam,
  isSafeColumnName,
  SqlParam,
  SubquerySpec,
} from './operator-registry';
import { castTypeForDialect } from './cast-types';
import { buildCombineSQL } from './combine-parser';
import { translateJoins } from './join-translator';

export interface BuiltSQL {
  sql: string;
  params: SqlParam[];
  /** UNION 模拟时的第二段 SQL */
  unionSQL?: string;
  unionParams?: SqlParam[];
}

const Q = '`';

function buildWhere(spec: TableSpec, ctx: BuildContext, extraParams: SqlParam[]): string {
  interface ConditionEntry {
    rawKey: string;
    sql: string;
    params: SqlParam[];
  }
  const entries: ConditionEntry[] = [];
  const conditionSQLMap = new Map<string, string>();
  const entryByKey = new Map<string, ConditionEntry>();

  for (const condition of spec.conditions) {
    const built = buildConditionSQL(condition, ctx);
    const entry = { rawKey: condition.rawKey, sql: built.sql, params: built.params };
    entries.push(entry);
    entryByKey.set(entry.rawKey, entry);
    conditionSQLMap.set(condition.rawKey, built.sql);
  }

  let where: string;
  if (spec.combineNode) {
    const combined = buildCombineSQL(spec.combineNode, conditionSQLMap);
    const referenced = collectNodeKeys(spec.combineNode);
    const restEntries = entries.filter((e) => !referenced.has(e.rawKey));
    // 组合表达式后面还要 AND 其他条件时必须整体加括号：
    // 组合内含 OR，不加括号时 AND 优先级更高，会让 OR 的一侧绕过后面的条件（含行级权限与假删标记）
    const needsGrouping = restEntries.length > 0 || spec.forcedWheres.length > 0;
    const combinedSql = combined.sql && needsGrouping ? `(${combined.sql})` : combined.sql;
    where = [combinedSql, ...restEntries.map((e) => e.sql)].filter((s) => s !== '').join(' AND ');
    // 参数顺序必须与 SQL 片段出现顺序一致：组合表达式先、组合外条件后
    for (const key of combined.usedOrder) {
      const entry = entryByKey.get(key);
      if (entry) {
        extraParams.push(...entry.params);
      }
    }
    for (const entry of restEntries) {
      extraParams.push(...entry.params);
    }
  } else {
    where = entries.map((e) => e.sql).join(' AND ');
    for (const entry of entries) {
      extraParams.push(...entry.params);
    }
  }

  if (spec.forcedWheres.length > 0) {
    // 强制过滤（行级权限、假删标记）整体 AND 在用户条件之上，用户条件必须先加括号
    const userWhere = where ? `(${where})` : '';
    const forcedSql = spec.forcedWheres
      .map((forced) => {
        extraParams.push(...forced.params);
        return forced.sql;
      })
      .join(' AND ');
    where = userWhere ? `${userWhere} AND ${forcedSql}` : forcedSql;
  }
  return where;
}

function collectNodeKeys(node: any, keys: Set<string> = new Set<string>()): Set<string> {
  if (!node) {
    return keys;
  }
  if (node.type === 'key') {
    keys.add(node.key);
  } else if (node.type === 'group') {
    node.children.forEach((c: any) => collectNodeKeys(c, keys));
  }
  return keys;
}

function buildColumnList(spec: TableSpec): string {
  return spec.columns
    .map((col) => {
      if (col.expression === '*') {
        return `${Q}${spec.name}${Q}.*`;
      }
      return col.alias ? `${col.expression} AS ${Q}${col.alias}${Q}` : col.expression;
    })
    .join(', ');
}

/** 去掉简单列引用上的表名限定：`User`.`id`、User.id -> id；其他表达式原样返回 */
export function stripTableQualifier(expression: string): string {
  const simpleQualified = /^\s*(?:`[^`]+`|[A-Za-z_][A-Za-z0-9_$]*)\s*\.\s*(`[^`]+`|[A-Za-z_][A-Za-z0-9_$]*)\s*$/;
  const match = simpleQualified.exec(expression);
  if (!match) {
    return expression;
  }
  const column = match[1];
  return column.startsWith('`') ? column.replace(/^`|`$/g, '') : column;
}

/**
 * UNION 模拟用的查询列：每一列都显式起别名。
 * 两个方言对 `SELECT User.id` 的结果列命名不同（SQLite 记作 User.id，MySQL 记作 id），
 * 显式别名后结果列名与全局 ORDER BY 的写法在两边一致。
 */
function buildUnionColumnList(spec: TableSpec): string {
  return spec.columns
    .map((col) => {
      if (col.expression === '*') {
        return `${Q}${spec.name}${Q}.*`;
      }
      if (col.alias) {
        return `${col.expression} AS ${Q}${col.alias}${Q}`;
      }
      return `${col.expression} AS ${Q}${stripTableQualifier(col.expression).replace(/`/g, '')}${Q}`;
    })
    .join(', ');
}

function buildJoinParts(spec: TableSpec): { joinSQL: string; unionJoins: ReturnType<typeof translateJoins>['unionJoins'] } {
  if (spec.joins.length === 0) {
    return { joinSQL: '', unionJoins: [] };
  }
  const { joinClauses, unionJoins } = translateJoins(spec.joins, spec.name, Q);
  return { joinSQL: joinClauses.join(' '), unionJoins };
}

export interface BuildOptions {
  /** 子查询 SQL 构建回调（{} 值对象场景），避免与 operator-registry 循环依赖 */
  buildSubquery?: (sub: SubquerySpec) => { sql: string; params: SqlParam[] };
  /** COUNT 查询标记 */
  isCount?: boolean;
  /** 数据库方言（sqlite/mysql），@cast 拼接时做类型映射 */
  databaseType?: string;
}

export function buildTableSQL(spec: TableSpec, options: BuildOptions = {}): BuiltSQL {
  const ctx: BuildContext = {
    quote: Q,
    alias: spec.joins.length > 0 ? spec.name : undefined,
    rawKeys: spec.rawKeys,
    castMap: spec.castMap,
    nullColumns: spec.nullColumns,
    databaseType: options.databaseType,
    buildSubquery: options.buildSubquery,
  };

  switch (spec.method) {
    case RequestMethod.POST:
      return buildInsert(spec);
    case RequestMethod.PUT:
      return buildUpdate(spec, options.databaseType);
    case RequestMethod.DELETE:
      return buildDelete(spec, options.databaseType);
    case RequestMethod.HEAD:
    case RequestMethod.HEADS:
      return buildSelectOrCount(spec, ctx, true);
    default:
      return buildSelectOrCount(spec, ctx, false);
  }
}

function buildSelectOrCount(spec: TableSpec, ctx: BuildContext, forceCount: boolean): BuiltSQL {
  const params: SqlParam[] = [];
  const isCount = forceCount || spec.query === 0;
  const { joinSQL, unionJoins } = buildJoinParts(spec);

  const selectClause = isCount
    ? `COUNT(*) AS ${Q}total${Q}`
    : buildColumnList(spec);
  const fromClause = `FROM ${Q}${spec.name}${Q}`;
  const where = buildWhere(spec, ctx, params);

  const groupClause = spec.group.length > 0 ? `GROUP BY ${spec.group.join(', ')}` : '';
  const havingClause =
    spec.having.length > 0
      ? `HAVING ${spec.having.map((h) => h.expression).join(spec.havingAnd ? ' AND ' : ' OR ')}`
      : '';
  const orderClause =
    !isCount && spec.order.length > 0
      ? `ORDER BY ${spec.order.map((o) => `${o.expression} ${o.direction}`).join(', ')}`
      : '';

  const segments = [selectClause, fromClause, joinSQL, where ? `WHERE ${where}` : '', groupClause, havingClause, orderClause];

  let limitClause = '';
  if (!isCount) {
    if (spec.compat && spec.page > 0) {
      // 兼容模式（page 从 1 起）：LIMIT offset, count（MySQL/SQLite 逗号语义一致）
      limitClause = `LIMIT ${(spec.page - 1) * spec.count}, ${spec.count}`;
    } else {
      limitClause = `LIMIT ${spec.count} OFFSET ${spec.page * spec.count}`;
    }
  }
  segments.push(limitClause);

  const sql = `SELECT ${segments.filter((s) => s !== '').join(' ')}`;

  // COUNT + GROUP BY：包一层子查询统计分组数（内层沿用与列表查询相同的投影，保证 HAVING 能引用列别名）
  const finalSQL = isCount && spec.group.length > 0
    ? `SELECT COUNT(*) AS ${Q}total${Q} FROM (${segments.map((s) => (s === selectClause ? `SELECT ${buildColumnList(spec)}` : s)).filter((s) => s !== '').join(' ')}) AS ${Q}grouped${Q}`
    : sql;

  if (unionJoins.length > 0) {
    // FULL/OUTER/SIDE：UNION 模拟（LEFT 段 + RIGHT 段排主表空）
    // SQLite/MySQL 兼容：UNION 成员不加括号，ORDER BY/LIMIT 统一置于复合语句末尾
    const unionJoin = unionJoins[0].join;
    const mainField = unionJoin.mainField;
    const joinRef = `${Q}${unionJoin.table}${Q}.${Q}${unionJoin.field}${Q}`;
    const mainRef = `${Q}${spec.name}${Q}.${Q}${mainField}${Q}`;
    const unionSelectClause = `SELECT ${isCount ? selectClause : buildUnionColumnList(spec)}`;
    const leftSegments = [
      unionSelectClause,
      fromClause,
      `LEFT JOIN ${Q}${unionJoin.table}${Q} ON ${joinRef} = ${mainRef}`,
      where ? `WHERE ${where}` : '',
    ];
    const leftPart = leftSegments.filter((s) => s !== '').join(' ');
    const rightWhere = where
      ? `(${where}) AND ${Q}${spec.name}${Q}.${Q}${mainField}${Q} IS NULL`
      : `${Q}${spec.name}${Q}.${Q}${mainField}${Q} IS NULL`;
    const rightSegments = [
      unionSelectClause,
      fromClause,
      `RIGHT JOIN ${Q}${unionJoin.table}${Q} ON ${joinRef} = ${mainRef}`,
      `WHERE ${rightWhere}`,
    ];
    const rightSQL = rightSegments.filter((s) => s !== '').join(' ');
    // UNION 的全局 ORDER BY 只能引用输出列名，不能带表名限定（MySQL 限制）：
    // 优先使用该列在查询列里的别名，否则去掉表名限定
    const unionOrderClause =
      spec.order.length > 0
        ? `ORDER BY ${spec.order
            .map((order) => {
              const aliased = spec.columns.find((column) => column.expression === order.expression && column.alias)
              return `${aliased ? aliased.alias : stripTableQualifier(order.expression)} ${order.direction}`
            })
            .join(', ')}`
        : '';
    const compoundTail = !isCount ? [unionOrderClause, limitClause].filter((s) => s !== '').join(' ') : '';
    const sql2 = [leftPart, 'UNION ALL', rightSQL, compoundTail].filter((s) => s !== '').join(' ');
    return { sql: sql2, params: [...params, ...params] };
  }

  return { sql: finalSQL, params };
}

function buildInsert(spec: TableSpec): BuiltSQL {
  const rows = Array.isArray(spec.data) ? spec.data : spec.data ? [spec.data] : null;
  if (!rows || rows.length === 0) {
    throw errIllegalArgument(`表 ${spec.name} 缺少新增数据`);
  }

  const columnSet: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!key.startsWith('@') && !columnSet.includes(key)) {
        columnSet.push(key);
      }
    }
  }
  for (const nullCol of spec.nullColumns) {
    if (!columnSet.includes(nullCol)) {
      columnSet.push(nullCol);
    }
  }
  if (columnSet.length === 0) {
    throw errIllegalArgument(`表 ${spec.name} 新增数据为空`);
  }
  columnSet.forEach((c) => {
    if (!isSafeColumnName(c)) {
      throw errIllegalArgument(`新增字段名不合法：${c}`);
    }
  });

  const params: SqlParam[] = [];
  const values = rows
    .map((row) => {
      const placeholders = columnSet.map((col) => {
        if (row[col] === undefined) {
          if (spec.nullColumns.has(col)) {
            return 'NULL';
          }
          params.push(null);
          return '?';
        }
        params.push(row[col]);
        return '?';
      });
      return `(${placeholders.join(', ')})`;
    })
    .join(', ');

  const sql = `INSERT INTO ${Q}${spec.name}${Q} (${columnSet.map((c) => `${Q}${c}${Q}`).join(', ')}) VALUES ${values}`;
  return { sql, params };
}

function buildUpdate(spec: TableSpec, databaseType?: string): BuiltSQL {
  const data = (Array.isArray(spec.data) ? spec.data[0] : spec.data) as Record<string, any> | undefined;
  const setKeys = data ? Object.keys(data).filter((k) => !k.startsWith('@')) : [];
  if (setKeys.length === 0 && spec.nullColumns.size === 0) {
    throw errIllegalArgument(`表 ${spec.name} 缺少更新数据`);
  }

  const params: SqlParam[] = [];
  const setParts: string[] = [];
  for (const key of setKeys) {
    if (!isSafeColumnName(key)) {
      throw errIllegalArgument(`更新字段名不合法：${key}`);
    }
    const cast = spec.castMap[key];
    params.push(data![key]);
    setParts.push(`${Q}${key}${Q} = ${cast ? `CAST(? AS ${castTypeForDialect(cast, databaseType)})` : '?'}`);
  }
  for (const nullCol of spec.nullColumns) {
    if (!setKeys.includes(nullCol)) {
      setParts.push(`${Q}${nullCol}${Q} = NULL`);
    }
  }

  const ctx: BuildContext = {
    quote: Q,
    rawKeys: spec.rawKeys,
    castMap: spec.castMap,
    nullColumns: spec.nullColumns,
    databaseType,
  };
  const where = buildWhere(spec, ctx, params);
  if (!where) {
    throw errConditionError('更新操作必须带 WHERE 条件（如 id）');
  }

  const sql = `UPDATE ${Q}${spec.name}${Q} SET ${setParts.join(', ')} WHERE ${where}`;
  return { sql, params };
}

function buildDelete(spec: TableSpec, databaseType?: string): BuiltSQL {
  const ctx: BuildContext = { quote: Q, rawKeys: spec.rawKeys, castMap: spec.castMap, nullColumns: spec.nullColumns, databaseType };
  const params: SqlParam[] = [];
  const where = buildWhere(spec, ctx, params);
  if (!where) {
    throw errConditionError('删除操作必须带 WHERE 条件（如 id）');
  }
  const sql = `DELETE FROM ${Q}${spec.name}${Q} WHERE ${where}`;
  return { sql, params };
}

/** 假删转译：DELETE SQL -> UPDATE SET deletedKey=deletedValue */
export function translateDeleteToFakeDelete(sql: string, deletedKey: string, deletedValue: any): string {
  return sql.replace(/^DELETE FROM (.+?) WHERE (.+)$/i, (_m, table, where) => {
    return `UPDATE ${table} SET ${Q}${deletedKey}${Q} = ? WHERE ${where}`;
  });
}

/** COUNT SQL（GETS 分页 total）：复用 WHERE/JOIN，SELECT 置 COUNT(*) */
export function buildCountSQL(spec: TableSpec): BuiltSQL {
  return buildTableSQL(spec, { isCount: true });
}

/** 检查参数中的引用占位（执行器决定解析顺序） */
export function extractReferencePaths(params: SqlParam[]): string[] {
  return params.filter(isReferenceParam).map((p) => (p as any)._reference);
}
