/** 请求体序列化：按设计方案 4.5 的标准写法把模型转回 JSON 文本 */

import type {
  ConditionRow,
  ConsoleEndpointName,
  ReferenceLink,
  RelationItem,
  RequestModel,
  TableNode,
} from './types'
import { buildConditionKey } from './operator-catalog'

const JOIN_TYPE_TO_SYMBOL: Record<string, string> = {
  APP: '@',
  LEFT: '<',
  INNER: '&',
  RIGHT: '>',
  FULL: '|',
}

interface SerializeNodeOptions {
  endpoint: ConsoleEndpointName
  /** 子表的分页写在自身配置里，主表的分页写在 `[]` 包装层 */
  inlinePaging: boolean
}

function serializeTableNode(node: TableNode, options: SerializeNodeOptions): Record<string, unknown> {
  const config: Record<string, unknown> = {}

  if (options.inlinePaging && node.shape === 'array') {
    if (node.paging.count !== undefined) {
      config.count = node.paging.count
    }
    if (node.paging.page !== undefined) {
      config.page = node.paging.page
    }
  }

  const joinItems = [
    ...node.relations
      .filter((relation): relation is Extract<RelationItem, { kind: 'join' }> => relation.kind === 'join')
      .map(
        (relation) =>
          `${JOIN_TYPE_TO_SYMBOL[relation.type]}/${relation.table}/${relation.mainField}/${relation.field}@`,
      ),
    ...node.extraJoins,
  ]
  if (joinItems.length > 0) {
    config['@join'] = joinItems.join(',')
  }

  if (node.fields.mode === 'explicit' || node.extraColumns.length > 0) {
    const items = [
      ...node.fields.picks.map((pick) => (pick.alias ? `${pick.expression}:${pick.alias}` : pick.expression)),
      ...node.extraColumns,
    ]
    if (items.length > 0) {
      config['@column'] = items.join(',')
    }
  }

  if (node.order.length > 0) {
    config['@order'] = node.order
      .map((item) => `${item.expression}${item.direction === 'desc' ? '-' : '+'}`)
      .join(',')
  }

  for (const condition of node.conditions) {
    serializeCondition(config, condition, options.endpoint)
  }

  for (const field of node.data) {
    config[field.column] = field.value
  }

  for (const relation of node.relations) {
    if (relation.kind !== 'child') {
      continue
    }
    const childConfig = serializeTableNode(relation.node, {
      endpoint: 'gets',
      inlinePaging: true,
    })
    if (relation.link) {
      serializeChildLink(childConfig, relation.link, node.table)
    }
    config[relation.table] = childConfig
  }

  for (const [key, value] of Object.entries(node.extras)) {
    config[key] = value
  }

  return config
}

/** 子表的关联写法放在配置最前面：`"userId@": "/User/id"` */
function serializeChildLink(config: Record<string, unknown>, link: ReferenceLink, parentTable: string): void {
  const entries: Record<string, unknown> = { [`${link.column}@`]: `/${parentTable}/${link.field}` }
  for (const [key, value] of Object.entries(config)) {
    entries[key] = value
  }
  Object.keys(config).forEach((key) => delete config[key])
  Object.assign(config, entries)
}

function serializeCondition(config: Record<string, unknown>, condition: ConditionRow, endpoint: ConsoleEndpointName): void {
  if (
    endpoint === 'put' &&
    (condition.operator === 'eq' || condition.operator === 'isNull') &&
    condition.column !== 'id'
  ) {
    // 更新请求里非 id 列的等于没有裸键写法，按设计 4.4 写成单元素的属于
    config[`${condition.column}{}`] = [condition.value]
    return
  }
  const key = buildConditionKey(condition.column, condition.operator)
  config[key] = condition.operator === 'isNull' || condition.operator === 'notNull' ? null : condition.value
}

/** 把模型序列化为两空格缩进的 JSON 文本 */
export function serializeRequest(model: RequestModel, endpoint: ConsoleEndpointName): string {
  let top: Record<string, unknown>
  if (model.shape === 'array' && model.root) {
    const wrapper: Record<string, unknown> = {}
    if (model.root.paging.count !== undefined) {
      wrapper.count = model.root.paging.count
    }
    if (model.root.paging.page !== undefined) {
      wrapper.page = model.root.paging.page
    }
    wrapper[model.root.table] = serializeTableNode(model.root, { endpoint, inlinePaging: false })
    for (const [key, value] of Object.entries(model.root.extras)) {
      wrapper[key] = value
    }
    for (const [key, value] of Object.entries(model.extraTables)) {
      wrapper[key] = value
    }
    top = { '[]': wrapper }
  } else if (model.shape === 'batch' && model.root) {
    const rows = model.rows.map((row) => {
      const entry: Record<string, unknown> = {}
      for (const field of row.fields) {
        entry[field.column] = field.value
      }
      return entry
    })
    top = { [model.root.table]: rows }
  } else if (model.root) {
    top = { [model.root.table]: serializeTableNode(model.root, { endpoint, inlinePaging: false }) }
  } else {
    top = {}
  }

  for (const [key, value] of Object.entries(model.extraTables)) {
    if (!(key in top)) {
      top[key] = value
    }
  }
  for (const [key, value] of Object.entries(model.extras)) {
    if (!(key in top)) {
      top[key] = value
    }
  }

  return JSON.stringify(top, null, 2)
}
