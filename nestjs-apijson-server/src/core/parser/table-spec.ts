/**
 * 解析后的表规格模型：request-parser 产出，sql-builder 消费
 */

import { RequestMethod } from '../protocol/request-method';
import { ConditionSpec, SubquerySpec } from '../sql/operator-registry';
import { ColumnItem, OrderItem, HavingExpression } from '../sql/column-parser';
import { JoinClause } from '../sql/join-translator';
import { CombineNode } from '../sql/combine-parser';

export interface DataReference {
  column: string;
  path: string;
  array: boolean;
}

export interface TableSpec {
  name: string;
  /** 响应键名（含 [] 形态时为 name[]） */
  responseKey: string;
  /** 响应路径：/User、[]/User、/User/Moment */
  path: string;
  isArray: boolean;
  method: RequestMethod;
  count: number;
  page: number;
  /** 0 仅总数 1 仅数据 2 总数+数据（GETS/HEADS 默认） */
  query: 0 | 1 | 2;
  compat: boolean;
  columns: ColumnItem[];
  order: OrderItem[];
  group: string[];
  having: HavingExpression[];
  havingAnd: boolean;
  combineExpression?: string;
  combineNode?: CombineNode;
  conditions: ConditionSpec[];
  joins: JoinClause[];
  rawKeys: Set<string>;
  castMap: Record<string, string>;
  nullColumns: Set<string>;
  jsonColumns: Set<string>;
  stringColumns: Set<string>;
  trimColumns: Set<string>;
  role?: string;
  database?: string;
  schema?: string;
  datasource?: string;
  explain?: boolean;
  cache?: string;
  /** 写操作：INSERT 数据行 / UPDATE SET 数据 */
  data?: Record<string, any> | Record<string, any>[];
  /** 写操作数据中的引用（值级 key@） */
  dataReferences: DataReference[];
  /** 嵌套子表 */
  children: TableSpec[];
  /** 额外强制 WHERE（OWNER 过滤/假删过滤），由验证层注入 */
  forcedWheres: { sql: string; params: any[] }[];
  depth: number;
  /** 子查询定义映射（{} 值对象） */
  subqueries: Map<string, SubquerySpec>;
}

export interface ParsedRequest {
  tables: TableSpec[];
  original: Record<string, any>;
  explain?: boolean;
  format?: boolean;
  version?: string;
  tag?: string;
}

export function createEmptyTableSpec(partial: Partial<TableSpec> & { name: string; path: string }): TableSpec {
  return {
    responseKey: partial.responseKey ?? partial.name,
    isArray: false,
    method: RequestMethod.GET,
    count: 10,
    page: 0,
    query: 2,
    compat: false,
    columns: [{ expression: '*', raw: '*' }],
    order: [],
    group: [],
    having: [],
    havingAnd: false,
    conditions: [],
    joins: [],
    rawKeys: new Set(),
    castMap: {},
    nullColumns: new Set(),
    jsonColumns: new Set(),
    stringColumns: new Set(),
    trimColumns: new Set(),
    dataReferences: [],
    children: [],
    forcedWheres: [],
    depth: 0,
    subqueries: new Map(),
    ...partial,
  };
}
