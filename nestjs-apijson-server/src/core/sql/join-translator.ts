/**
 * JOIN 模型与 MySQL 方言转译
 * 对齐 java-APIJSON 11 种 JOIN 类型（AbstractSQLConfig L3805-3839）：
 *   * CROSS  @ APP(执行器内存关联)  < LEFT  > RIGHT  & INNER
 *   | FULL  ! OUTER  ^ SIDE  ( ANTI  ) FOREIGN  ~ ASOF
 * MySQL 不支持的类型按官方等价语义转译（FULL/SIDE/OUTER 用 UNION 模拟）
 */

import { errIllegalArgument } from '../protocol/error-codes';

export type JoinType =
  | 'CROSS'
  | 'APP'
  | 'LEFT'
  | 'RIGHT'
  | 'INNER'
  | 'FULL'
  | 'OUTER'
  | 'SIDE'
  | 'ANTI'
  | 'FOREIGN'
  | 'ASOF';

export interface JoinClause {
  type: JoinType;
  /** 副表名（同时作为别名） */
  table: string;
  /** 副表引用字段（userId@ 中的 userId） */
  field: string;
  /** 主表字段（默认与副表引用字段同名） */
  mainField: string;
  /** 副表附加条件（对象值） */
  extraOn?: Record<string, any>;
}

const JOIN_SYMBOL_MAP: Record<string, JoinType> = {
  '*': 'CROSS',
  '@': 'APP',
  '<': 'LEFT',
  '>': 'RIGHT',
  '&': 'INNER',
  '|': 'FULL',
  '': 'FULL',
  '!': 'OUTER',
  '^': 'SIDE',
  '(': 'ANTI',
  ')': 'FOREIGN',
  '~': 'ASOF',
};

/** 官方 JOIN_COPY_KEY_LIST：副表自动继承的主表指令（对齐 AbstractParser L1517-1536） */
export const JOIN_COPY_KEY_LIST = [
  '@role',
  '@database',
  '@datasource',
  '@schema',
  '@column',
  '@null',
  '@cast',
  '@combine',
  '@group',
  '@having',
  '@having&',
  '@order',
  '@raw',
];

/**
 * 解析 @join 字符串，如 "@/Comment/userId@"、"&/Table/mainField/field@"、"* /Table"（CROSS 无字段）
 * 项格式：<symbol>/table/field@ 或 <symbol>/table/mainField/field@ 或 <symbol>/table（仅 CROSS）
 */
export function parseJoinString(joinValue: any): JoinClause[] {
  if (!joinValue) {
    return [];
  }
  if (Array.isArray(joinValue)) {
    return joinValue.flatMap((item) => parseJoinString(item));
  }
  if (typeof joinValue !== 'string') {
    return [];
  }
  const clauses: JoinClause[] = [];
  for (const itemRaw of joinValue.split(',')) {
    const item = itemRaw.trim();
    if (!item) {
      continue;
    }
    const m = item.match(/^([*@<>&|^()!~]?)\/([A-Za-z_][A-Za-z0-9_]*)(?:\/([A-Za-z_][A-Za-z0-9_]*))?(?:\/([A-Za-z_][A-Za-z0-9_]*))?@?$/);
    if (!m) {
      throw errIllegalArgument(`@join 配置不合法：${item}`);
    }
    const [, symbol, table, fieldOrMain, fieldMaybe] = m;
    const type = JOIN_SYMBOL_MAP[symbol ?? ''] ?? 'INNER';
    // CROSS JOIN 无关联字段（笛卡尔积）
    if (fieldOrMain === undefined) {
      if (type !== 'CROSS') {
        throw errIllegalArgument(`@join 配置不合法：${item}（该 JOIN 类型需要关联字段）`);
      }
      clauses.push({ type, table, field: '', mainField: '' });
      continue;
    }
    clauses.push({
      type,
      table,
      field: fieldMaybe ?? fieldOrMain,
      mainField: fieldMaybe ? fieldOrMain : fieldOrMain,
    });
  }
  return clauses;
}

export interface JoinSQLResult {
  /** 单 SQL 可表达的 JOIN 子句（LEFT/RIGHT/INNER/CROSS/ANTI/FOREIGN/ASOF） */
  joinClauses: string[];
  /** 需要 UNION 模拟的 JOIN（FULL/OUTER/SIDE）：生成两段 SQL 的附加 where */
  unionJoins: UnionJoinSpec[];
  /** APP JOIN：交由执行器内存关联 */
  appJoins: JoinClause[];
}

export interface UnionJoinSpec {
  join: JoinClause;
  /** 第二段（RIGHT 方向）需要的主表 IS NULL 过滤 */
  secondWhere: string;
}

export function translateJoins(joins: JoinClause[], mainAlias: string, quote: string): JoinSQLResult {
  const q = quote;
  const joinClauses: string[] = [];
  const unionJoins: UnionJoinSpec[] = [];
  const appJoins: JoinClause[] = [];

  for (const join of joins) {
    const joinRef = `${q}${join.table}${q}.${q}${join.field}${q}`;
    const mainRef = `${q}${mainAlias}${q}.${q}${join.mainField}${q}`;
    switch (join.type) {
      case 'APP':
        appJoins.push(join);
        break;
      case 'CROSS':
        joinClauses.push(`CROSS JOIN ${q}${join.table}${q}`);
        break;
      case 'LEFT':
        joinClauses.push(`LEFT JOIN ${q}${join.table}${q} ON ${joinRef} = ${mainRef}`);
        break;
      case 'RIGHT':
        joinClauses.push(`RIGHT JOIN ${q}${join.table}${q} ON ${joinRef} = ${mainRef}`);
        break;
      case 'INNER':
        joinClauses.push(`INNER JOIN ${q}${join.table}${q} ON ${joinRef} = ${mainRef}`);
        break;
      case 'ANTI':
        // ANTI: A & !B -> LEFT JOIN + 副表字段 IS NULL
        joinClauses.push(`LEFT JOIN ${q}${join.table}${q} ON ${joinRef} = ${mainRef}`);
        joinClauses.push(`AND ${q}${join.table}${q}.${q}${join.field}${q} IS NULL`);
        break;
      case 'FOREIGN':
        joinClauses.push(`RIGHT JOIN ${q}${join.table}${q} ON ${joinRef} = ${mainRef}`);
        joinClauses.push(`AND ${q}${mainAlias}${q}.${q}${join.mainField}${q} IS NULL`);
        break;
      case 'ASOF':
        // MySQL 无 ASOF：降级为按字段相等 + 最近一条语义（文档标注降级）
        joinClauses.push(`LEFT JOIN ${q}${join.table}${q} ON ${joinRef} = ${mainRef}`);
        break;
      case 'FULL':
      case 'OUTER':
      case 'SIDE':
        // UNION 模拟由 builder 生成两段 SELECT，此处登记
        unionJoins.push({ join, secondWhere: `${mainRef} IS NULL` });
        break;
    }
  }
  return { joinClauses, unionJoins, appJoins };
}
