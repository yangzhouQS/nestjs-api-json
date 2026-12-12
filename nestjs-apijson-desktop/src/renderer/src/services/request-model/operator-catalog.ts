import type { OperatorId } from './types'

export interface OperatorDef {
  id: OperatorId
  label: string
  /** 条件键的后缀，空字符串表示不带后缀（等于） */
  suffix: string
  valueKind: 'none' | 'single' | 'pair' | 'list'
  needsValue: boolean
}

/**
 * 构建器提供的运算符目录。键后缀的识别顺序与服务端一致（长后缀优先），
 * `*~`、`}{`、`!}{`、`!<>`、`<>`、`[`、`{` 不在目录内，出现时按“高级写法”原样保留
 */
export const OPERATOR_CATALOG: OperatorDef[] = [
  { id: 'eq', label: '等于', suffix: '', valueKind: 'single', needsValue: true },
  { id: 'ne', label: '不等于', suffix: '!', valueKind: 'single', needsValue: true },
  { id: 'isNull', label: '为空', suffix: '', valueKind: 'none', needsValue: false },
  { id: 'notNull', label: '不为空', suffix: '!', valueKind: 'none', needsValue: false },
  { id: 'gt', label: '大于', suffix: '>', valueKind: 'single', needsValue: true },
  { id: 'gte', label: '不小于', suffix: '>=', valueKind: 'single', needsValue: true },
  { id: 'lt', label: '小于', suffix: '<', valueKind: 'single', needsValue: true },
  { id: 'lte', label: '不大于', suffix: '<=', valueKind: 'single', needsValue: true },
  { id: 'like', label: '模糊包含', suffix: '$', valueKind: 'single', needsValue: true },
  { id: 'regexp', label: '正则匹配', suffix: '~', valueKind: 'single', needsValue: true },
  { id: 'between', label: '介于', suffix: '%', valueKind: 'pair', needsValue: true },
  { id: 'notBetween', label: '不介于', suffix: '!%', valueKind: 'pair', needsValue: true },
  { id: 'in', label: '属于', suffix: '{}', valueKind: 'list', needsValue: true },
  { id: 'notIn', label: '不属于', suffix: '!{}', valueKind: 'list', needsValue: true },
]

/**
 * 与服务端 getWhereItem 一致的后缀尝试顺序。目录外的后缀也参与匹配：
 * `*~`、`}{`、`!}{`、`!<>`、`<>` 命中后返回 operator 为 null（进 extras），
 * 避免被目录内的 `~`、`{}`、`>`、`<` 抢先误识别
 */
const SERVER_SUFFIX_ORDER: Array<{ suffix: string; id: OperatorId | null }> = [
  { suffix: '$', id: 'like' },
  { suffix: '*~', id: null },
  { suffix: '~', id: 'regexp' },
  { suffix: '!%', id: 'notBetween' },
  { suffix: '%', id: 'between' },
  { suffix: '!{}', id: 'notIn' },
  { suffix: '{}', id: 'in' },
  { suffix: '}{', id: null },
  { suffix: '!}{', id: null },
  { suffix: '!<>', id: null },
  { suffix: '<>', id: null },
  { suffix: '>=', id: 'gte' },
  { suffix: '<=', id: 'lte' },
  { suffix: '>', id: 'gt' },
  { suffix: '<', id: 'lt' },
]

export interface RecognizedKey {
  /** null 表示构建器目录外的写法（高级写法），按 extras 保留 */
  operator: OperatorId | null
  column: string
}

/** 从条件键里识别目录内的运算符；识别不出时 operator 为 null */
export function recognizeOperator(rawKey: string): RecognizedKey {
  for (const item of SERVER_SUFFIX_ORDER) {
    if (rawKey.endsWith(item.suffix)) {
      if (item.id === null) {
        return { operator: null, column: rawKey }
      }
      return {
        operator: item.id,
        column: rawKey.slice(0, rawKey.length - item.suffix.length),
      }
    }
  }
  // 列名函数后缀（LENGTH/JSON_LENGTH），构建器不编辑
  if (rawKey.endsWith('[') || rawKey.endsWith('{')) {
    return { operator: null, column: rawKey }
  }
  if (rawKey.endsWith('!')) {
    return { operator: 'ne', column: rawKey.slice(0, -1) }
  }
  return { operator: null, column: rawKey }
}

/** 由列名与运算符拼出条件键；为空、不为空共享无后缀与 `!`，靠值区分 */
export function buildConditionKey(column: string, operator: OperatorId): string {
  const def = OPERATOR_CATALOG.find((item) => item.id === operator)
  if (!def) {
    throw new Error(`未知的运算符：${operator}`)
  }
  if (def.id === 'isNull') {
    return column
  }
  return `${column}${def.suffix}`
}

export function isCatalogOperatorId(value: unknown): value is OperatorId {
  return typeof value === 'string' && OPERATOR_CATALOG.some((item) => item.id === value)
}
