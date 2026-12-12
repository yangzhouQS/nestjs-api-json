/** 条件行的共用规则：运算符按列类型过滤、草稿完成判定（设计方案 5.3 与附录） */

import { OPERATOR_CATALOG } from '@renderer/services/request-model'
import type { OperatorId, ValueKind } from '@renderer/services/request-model'

/** 服务端保留键，不能作为条件或排序字段（设计方案 4.4） */
export const RESERVED_FIELD_KEYS = new Set(['count', 'page', 'query', 'compat', 'join', 'range', 'from', 'total'])

const likeOrRegexp = (operator: OperatorId): boolean => operator === 'like' || operator === 'regexp'
const betweenOps = (operator: OperatorId): boolean => operator === 'between' || operator === 'notBetween'

/** 日期时间列不提供模糊与正则，布尔列不提供模糊、正则与介于 */
export function operatorOptionsFor(kind: ValueKind): OperatorId[] {
  return OPERATOR_CATALOG.filter((item) => {
    if (likeOrRegexp(item.id) && (kind === 'datetime' || kind === 'date' || kind === 'boolean')) {
      return false
    }
    if (betweenOps(item.id) && kind === 'boolean') {
      return false
    }
    return true
  }).map((item) => item.id)
}

export function operatorLabel(operator: OperatorId): string {
  return OPERATOR_CATALOG.find((item) => item.id === operator)?.label ?? operator
}

export interface ConditionDraftCore {
  column: string
  operator: OperatorId
  value: unknown
}

/** 草稿是否完成：列与运算符必填；为空/不为空不需要值，其余要求值非空 */
export function isConditionComplete(draft: ConditionDraftCore): boolean {
  if (!draft.column || !draft.operator) {
    return false
  }
  const def = OPERATOR_CATALOG.find((item) => item.id === draft.operator)
  if (!def || !def.needsValue) {
    return true
  }
  return draft.value !== null && draft.value !== undefined && draft.value !== ''
}
