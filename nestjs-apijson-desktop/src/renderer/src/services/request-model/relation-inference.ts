/**
 * 外键列与子表候选的推断（设计方案 5.6）。
 * 推断只是建议，所有结果都允许在界面上手动修改。
 * 表名与列名的比较忽略大小写与下划线。
 */

import type { TableSchema } from '@shared/admin-protocol'

/** 忽略大小写与下划线后的标识符 */
export function normalizeIdentifier(name: string): string {
  return name.toLowerCase().replace(/_/g, '')
}

/** 在表名清单里按忽略大小写与下划线的方式找到表；找不到返回 undefined */
export function findTableName(tableNames: string[], candidate: string): string | undefined {
  const target = normalizeIdentifier(candidate)
  return tableNames.find((name) => normalizeIdentifier(name) === target)
}

/** 表的主键列；没有主键列时回退到名为 id 的列；两者都没有返回 null */
export function primaryKeyColumn(schema: TableSchema | undefined): string | null {
  if (!schema) {
    return null
  }
  const pk = schema.columns.find((column) => column.primaryKey)
  if (pk) {
    return pk.name
  }
  const id = schema.columns.find((column) => column.name.toLowerCase() === 'id')
  return id ? id.name : null
}

export interface ForeignKeyRef {
  /** 外键列名 */
  column: string
  /** 指向的表名 */
  targetTable: string
  /** 指向的列名（目标表主键或 id 列） */
  targetField: string
}

/** 列名以 `Id` 结尾时去掉后缀匹配表名（忽略大小写与下划线）；命中返回表名，否则 null */
export function inferForeignKeyTarget(column: string, tableNames: string[]): string | null {
  if (!column.endsWith('Id') || column.length <= 2) {
    return null
  }
  return findTableName(tableNames, column.slice(0, -2)) ?? null
}

/**
 * 外键推断：候选表存在且能解析出目标列时记为外键；
 * 候选表结构未知（schemaOf 返回 undefined）时返回 null，此时可先拉取结构再用本函数重算
 */
export function inferForeignKey(
  column: string,
  tableNames: string[],
  schemaOf: (table: string) => TableSchema | undefined,
): ForeignKeyRef | null {
  const table = inferForeignKeyTarget(column, tableNames)
  if (!table) {
    return null
  }
  const field = primaryKeyColumn(schemaOf(table))
  if (!field) {
    return null
  }
  return { column, targetTable: table, targetField: field }
}

export interface ChildTableCandidate {
  /** 候选子表名 */
  table: string
  /** 子表里指向当前表的关联列名 */
  column: string
}

/**
 * 当前表的子表候选：其它表中存在列名（忽略大小写与下划线）等于“当前表名 + id”的列。
 * 依赖传入的表结构；结构未加载的表不参与推断
 */
export function listChildTableCandidates(
  currentTable: string,
  tableNames: string[],
  schemaOf: (table: string) => TableSchema | undefined,
): ChildTableCandidate[] {
  const target = `${normalizeIdentifier(currentTable)}id`
  const current = normalizeIdentifier(currentTable)
  const result: ChildTableCandidate[] = []
  for (const name of tableNames) {
    if (normalizeIdentifier(name) === current) {
      continue
    }
    const schema = schemaOf(name)
    if (!schema) {
      continue
    }
    const column = schema.columns.find((item) => normalizeIdentifier(item.name) === target)
    if (column) {
      result.push({ table: name, column: column.name })
    }
  }
  return result
}

/**
 * 候选副表里指向当前表的外键列（副表列名为“当前表名 + Id”），
 * 用于添加关联对话框的连接页签预填；没有则返回 null
 */
export function findForeignColumnTo(
  candidateTable: string,
  currentTable: string,
  schemaOf: (table: string) => TableSchema | undefined,
): { column: string; field: string } | null {
  if (normalizeIdentifier(candidateTable) === normalizeIdentifier(currentTable)) {
    return null
  }
  const schema = schemaOf(candidateTable)
  if (!schema) {
    return null
  }
  const target = `${normalizeIdentifier(currentTable)}id`
  const column = schema.columns.find((item) => normalizeIdentifier(item.name) === target)
  if (!column) {
    return null
  }
  const currentSchema = schemaOf(currentTable)
  const field = primaryKeyColumn(currentSchema)
  if (!field) {
    return null
  }
  return { column: column.name, field }
}
