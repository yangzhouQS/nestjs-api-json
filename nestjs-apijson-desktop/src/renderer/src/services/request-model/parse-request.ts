/** 请求体解析：按设计方案 4.4 的识别规则把 JSON 转为请求模型 */

import type {
  ColumnPick,
  ConditionRow,
  ConsoleEndpointName,
  JoinType,
  ModelProblem,
  OrderItem,
  ParsedRequest,
  ReferenceLink,
  RelationItem,
  RequestModel,
  TableNode,
} from './types'
import { recognizeOperator, OPERATOR_CATALOG } from './operator-catalog'
import type { OperatorId } from './types'

/** 行标识计数器：仅用于界面定位，不进入 JSON */
let rowSeq = 0

function nextRowId(prefix: string): string {
  rowSeq += 1
  return `${prefix}-${rowSeq.toString(36)}`
}

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const TABLE_COLUMN_RE = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/

function isTableLikeKey(key: string): boolean {
  return IDENT_RE.test(key)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isContainer(value: unknown): boolean {
  return isPlainObject(value) || Array.isArray(value)
}

/** 与服务端一致：值对象带 from 时是子查询条件 */
function hasSubqueryMarker(value: Record<string, unknown>): boolean {
  return value.from !== undefined || value['@from'] !== undefined
}

/** 与服务端 looksLikeTableConfig 一致：键全是 @、配置键或表名样式 */
function looksLikeTableConfig(value: Record<string, unknown>): boolean {
  const keys = Object.keys(value)
  if (keys.length === 0) {
    return true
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
  )
}

/** 顶层逗号切分（括号与引号内的逗号忽略），与服务端 splitTopLevel 一致 */
function splitTopLevel(input: string): string[] {
  const parts: string[] = []
  let depth = 0
  let inQuote = false
  let current = ''
  for (const ch of input) {
    if (ch === "'" || ch === '`') {
      inQuote = !inQuote
      current += ch
    } else if (!inQuote && ch === '(') {
      depth += 1
      current += ch
    } else if (!inQuote && ch === ')') {
      depth -= 1
      current += ch
    } else if (!inQuote && depth === 0 && ch === ',') {
      parts.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  if (current.trim() !== '') {
    parts.push(current)
  }
  return parts.map((p) => p.trim()).filter((p) => p !== '')
}

function isPureColumnExpression(item: string): boolean {
  return IDENT_RE.test(item) || TABLE_COLUMN_RE.test(item)
}

/** 忽略大小写与下划线的表名比较 */
function normalizeTableName(name: string): string {
  return name.toLowerCase().replace(/_/g, '')
}

const READ_ENDPOINTS: ReadonlySet<ConsoleEndpointName> = new Set(['get', 'gets', 'head', 'heads', 'crud'])

const JOIN_SYMBOL_TO_TYPE: Record<string, JoinType> = {
  '@': 'APP',
  '<': 'LEFT',
  '&': 'INNER',
  '>': 'RIGHT',
  '|': 'FULL',
}

const JOIN_ITEM_RE =
  /^([*@<>&|^()!~]?)\/([A-Za-z_][A-Za-z0-9_]*)(?:\/([A-Za-z_][A-Za-z0-9_]*))?(?:\/([A-Za-z_][A-Za-z0-9_]*))?@?$/

interface FieldsParse {
  mode: 'all' | 'explicit'
  picks: ColumnPick[]
  extraColumns: string[]
}

/**
 * 解析 @column / columns：
 * 单个 `*` 记为全选；纯列名（含 JOIN 的 表.列）进入勾选；函数、别名等表达式进入 extraColumns；
 * 无法表示的组合（`*` 与其它项混用、非字符串值）返回 null，整串进 extras
 */
function parseFieldsValue(rawValue: unknown): FieldsParse | null {
  if (typeof rawValue !== 'string') {
    return null
  }
  const items = splitTopLevel(rawValue)
  if (items.length === 0) {
    return { mode: 'all', picks: [], extraColumns: [] }
  }
  if (items.length === 1 && items[0] === '*') {
    return { mode: 'all', picks: [], extraColumns: [] }
  }
  if (items.some((item) => item === '*')) {
    return null
  }
  const picks: ColumnPick[] = []
  const extraColumns: string[] = []
  for (const item of items) {
    if (isPureColumnExpression(item)) {
      picks.push({ expression: item })
    } else {
      extraColumns.push(item)
    }
  }
  return { mode: 'explicit', picks, extraColumns }
}

/**
 * 解析 @order / order：纯列名加可选的 `+`/`-` 进入排序项；
 * 含任何其它表达式时返回 null，整串进 extras
 */
function parseOrderValue(rawValue: unknown): OrderItem[] | null {
  if (typeof rawValue !== 'string') {
    return null
  }
  const items = splitTopLevel(rawValue)
  const result: OrderItem[] = []
  for (const raw of items) {
    let item = raw
    let direction: 'asc' | 'desc' = 'asc'
    if (item.endsWith('+')) {
      direction = 'asc'
      item = item.slice(0, -1).trim()
    } else if (item.endsWith('-')) {
      direction = 'desc'
      item = item.slice(0, -1).trim()
    }
    if (!isPureColumnExpression(item)) {
      return null
    }
    result.push({ expression: item, direction })
  }
  return result
}

/**
 * 解析 @join / join：五种常用连接进入关联列表；
 * CROSS 等其它符号与不合法的项进入 extraJoins；非字符串值返回 null
 */
function parseJoinValue(rawValue: unknown): { relations: RelationItem[]; extraJoins: string[] } | null {
  if (typeof rawValue !== 'string') {
    return null
  }
  const relations: RelationItem[] = []
  const extraJoins: string[] = []
  for (const raw of rawValue.split(',')) {
    const item = raw.trim()
    if (item === '') {
      continue
    }
    const match = item.match(JOIN_ITEM_RE)
    if (!match) {
      extraJoins.push(item)
      continue
    }
    const [, symbol, table, mainOrField, fieldMaybe] = match
    const type = JOIN_SYMBOL_TO_TYPE[symbol ?? '']
    if (!type || mainOrField === undefined) {
      extraJoins.push(item)
      continue
    }
    relations.push({
      kind: 'join',
      type,
      table,
      mainField: mainOrField,
      field: fieldMaybe ?? mainOrField,
    })
  }
  return { relations, extraJoins }
}

/** 尝试把一个键值解析为条件行；值形态不符或目录外写法返回 null（进 extras） */
function tryParseCondition(rawKey: string, value: unknown): ConditionRow | null {
  const { operator: recognized, column } = recognizeOperator(rawKey)
  let operator: OperatorId
  if (recognized === null) {
    // 键带目录外后缀（`<>`、`}{`、`*~`、`[`、`{`）或列名不是纯标识符时不进条件
    if (column !== rawKey || !isPureColumnExpression(rawKey)) {
      return null
    }
    if (value === null) {
      operator = 'isNull'
    } else if (isContainer(value)) {
      return null
    } else {
      operator = 'eq'
    }
  } else if (recognized === 'ne' && value === null) {
    operator = 'notNull'
  } else {
    operator = recognized
  }
  const def = OPERATOR_CATALOG.find((item) => item.id === operator)
  if (!def) {
    return null
  }
  switch (def.valueKind) {
    case 'none':
      if (value !== null) {
        return null
      }
      break
    case 'single':
      if (isContainer(value)) {
        return null
      }
      break
    case 'pair':
      if (!Array.isArray(value) || value.length !== 2) {
        return null
      }
      break
    case 'list':
      if (!Array.isArray(value) || value.length === 0) {
        return null
      }
      break
  }
  return { id: nextRowId('cond'), column, operator, value }
}

/** 数组包装层可下放的配置键，与服务端 parseArrayWrapper 一致 */
const HOIST_KEYS = ['count', 'page', 'query', 'compat', 'join'] as const

interface ParseNodeResult {
  node: TableNode
  /** 子表内匹配到祖先表的引用赋值 */
  link?: ReferenceLink
}

interface ParseNodeOptions {
  endpoint: ConsoleEndpointName
  shape: 'object' | 'array'
  isChild: boolean
  /** 从主表到当前表的祖先表名，含当前表 */
  ancestors: string[]
  /** 数组包装层合并进来的未识别键 */
  presetExtras?: Record<string, unknown>
  problems: ModelProblem[]
}

function createTableNode(table: string, shape: 'object' | 'array'): TableNode {
  return {
    table,
    shape,
    fields: { mode: 'all', picks: [] },
    conditions: [],
    data: [],
    order: [],
    paging: {},
    relations: [],
    extras: {},
    extraJoins: [],
    extraColumns: [],
  }
}

/** 构建器创建全新节点时使用（模型层之外也会用到） */
export function createEmptyTableNode(table: string, shape: 'object' | 'array'): TableNode {
  return createTableNode(table, shape)
}

function parseTableNode(table: string, config: Record<string, unknown>, options: ParseNodeOptions): ParseNodeResult {
  const { endpoint, shape, isChild, ancestors, presetExtras, problems } = options
  const node = createTableNode(table, shape)
  node.extras = { ...(presetExtras ?? {}) }

  let fieldsAssigned = false
  let orderAssigned = false
  let joinAssigned = false
  let link: ReferenceLink | undefined

  for (const [key, value] of Object.entries(config)) {
    // ---------- 指令与配置键 ----------
    if (key === '@column' || key === 'columns') {
      const parsed = parseFieldsValue(value)
      if (!parsed || fieldsAssigned) {
        node.extras[key] = value
        continue
      }
      node.fields = { mode: parsed.mode, picks: parsed.picks }
      node.extraColumns = parsed.extraColumns
      fieldsAssigned = true
      continue
    }
    if (key === '@order' || key === 'order') {
      const parsed = parseOrderValue(value)
      if (!parsed || orderAssigned) {
        node.extras[key] = value
        continue
      }
      node.order = parsed
      orderAssigned = true
      continue
    }
    if (key === '@join' || key === 'join') {
      const parsed = parseJoinValue(value)
      if (!parsed || joinAssigned) {
        node.extras[key] = value
        continue
      }
      node.relations.push(...parsed.relations)
      node.extraJoins.push(...parsed.extraJoins)
      joinAssigned = true
      continue
    }
    if (key === 'count' || key === 'page') {
      // 分页只在数组形态下表达；单对象形态里原样保留
      if (shape === 'array' && typeof value === 'number' && Number.isFinite(value)) {
        node.paging[key] = value
      } else {
        node.extras[key] = value
      }
      continue
    }
    if (key === 'query' || key === 'compat' || key === 'range' || key === 'from' || key === 'total') {
      node.extras[key] = value
      continue
    }
    if (key.startsWith('@')) {
      node.extras[key] = value
      continue
    }

    // ---------- 引用赋值 ----------
    if (key.endsWith('@')) {
      if (!key.endsWith('{}@') && isChild && typeof value === 'string' && value.startsWith('/')) {
        const segments = value.slice(1).split('/')
        const column = key.slice(0, -1)
        const matched =
          segments.length === 2 &&
          segments.every((segment) => segment !== '') &&
          ancestors.some((name) => normalizeTableName(name) === normalizeTableName(segments[0]))
        if (matched && !link) {
          link = { column, field: segments[1] }
          continue
        }
      }
      node.extras[key] = value
      continue
    }

    // ---------- 读取端点：子表、子查询、条件 ----------
    if (READ_ENDPOINTS.has(endpoint)) {
      const childName = detectChildTable(key, value)
      if (childName) {
        const childConfig = (key === '[]' ? (value as Record<string, unknown>)[childName] : value) as Record<string, unknown>
        const child = parseTableNode(childName, childConfig, {
          endpoint: 'gets',
          shape: 'array',
          isChild: true,
          ancestors: [...ancestors, childName],
          problems,
        })
        node.relations.push({ kind: 'child', table: childName, node: child.node, link: child.link })
        continue
      }
      if (isPlainObject(value) && hasSubqueryMarker(value)) {
        node.extras[key] = value
        continue
      }
      const condition = tryParseCondition(key, value)
      if (condition) {
        node.conditions.push(condition)
      } else {
        node.extras[key] = value
      }
      continue
    }

    // ---------- 写入端点 ----------
    if (endpoint === 'post') {
      const { operator } = recognizeOperator(key)
      if (operator !== null) {
        // post 不支持条件运算符键，原样保留，发送后由服务端拒绝
        node.extras[key] = value
        continue
      }
      node.data.push({ id: nextRowId('data'), column: key, value })
      continue
    }
    if (endpoint === 'put') {
      if (key === 'id') {
        const condition = tryParseCondition(key, value)
        if (condition) {
          node.conditions.push(condition)
        } else {
          node.extras[key] = value
        }
        continue
      }
      const { operator } = recognizeOperator(key)
      if (operator !== null) {
        const condition = tryParseCondition(key, value)
        if (condition) {
          node.conditions.push(condition)
        } else {
          node.extras[key] = value
        }
        continue
      }
      // 其余普通键一律是要修改的数据（含对象、数组值）
      node.data.push({ id: nextRowId('data'), column: key, value })
      continue
    }
    // delete：全部进条件，对象与数组值进 extras
    const condition = tryParseCondition(key, value)
    if (condition) {
      node.conditions.push(condition)
    } else {
      node.extras[key] = value
    }
  }

  return { node, link }
}

/** 键是表名或 `[]`，值是像表配置的普通对象时识别为子表；返回子表名 */
function detectChildTable(key: string, value: unknown): string | null {
  if (!isPlainObject(value) || hasSubqueryMarker(value) || !looksLikeTableConfig(value)) {
    return null
  }
  if (isTableLikeKey(key)) {
    return key
  }
  if (key === '[]') {
    const tableKeys = Object.keys(value).filter((k) => isTableLikeKey(k) && isPlainObject(value[k]))
    return tableKeys.length === 1 ? tableKeys[0] : null
  }
  return null
}

function parseTopLevel(request: Record<string, unknown>, endpoint: ConsoleEndpointName, problems: ModelProblem[]): RequestModel {
  const model: RequestModel = { shape: 'none', root: null, rows: [], extras: {}, extraTables: {} }
  let rootTaken = false

  const takeRoot = (
    table: string,
    shape: 'object' | 'array',
    config: Record<string, unknown>,
    presetExtras?: Record<string, unknown>,
  ): void => {
    model.shape = shape
    model.root = parseTableNode(table, config, {
      endpoint,
      shape,
      isChild: false,
      ancestors: [table],
      presetExtras,
      problems,
    }).node
    rootTaken = true
  }

  const takeBatch = (table: string, entries: unknown[]): void => {
    model.shape = 'batch'
    model.root = createTableNode(table, 'array')
    model.rows = entries.map((entry, index) => {
      if (!isPlainObject(entry)) {
        problems.push({ message: `批量写入第 ${index + 1} 行不是对象，已忽略` })
        return { id: nextRowId('row'), fields: [] }
      }
      return {
        id: nextRowId('row'),
        fields: Object.entries(entry).map(([column, fieldValue]) => ({
          id: nextRowId('data'),
          column,
          value: fieldValue,
        })),
      }
    })
    rootTaken = true
  }

  for (const [key, value] of Object.entries(request)) {
    if (rootTaken) {
      // 已有主表：表样式的键进 extraTables，其余进顶层 extras
      if ((isTableLikeKey(key) || key.endsWith('[]')) && (isPlainObject(value) || Array.isArray(value))) {
        model.extraTables[key] = value
      } else {
        model.extras[key] = value
      }
      continue
    }

    if (key === '[]') {
      if (parseArrayWrapper(model, value, endpoint, problems)) {
        rootTaken = true
      }
      continue
    }
    if (key.endsWith('[]')) {
      const name = key.slice(0, -2)
      if (Array.isArray(value)) {
        takeBatch(name, value)
      } else if (isPlainObject(value)) {
        if (parseArrayShorthand(model, name, value, endpoint, problems)) {
          rootTaken = true
        }
      } else {
        model.extras[key] = value
      }
      continue
    }
    if (isTableLikeKey(key) && Array.isArray(value)) {
      takeBatch(key, value)
      continue
    }
    if (isTableLikeKey(key) && isPlainObject(value)) {
      takeRoot(key, 'object', value)
      continue
    }
    model.extras[key] = value
  }
  return model
}

/** `{"[]": {...}}`：包装层取第一张表为主表，其余表进 extraTables 并提示；设置主表后返回 true */
function parseArrayWrapper(
  model: RequestModel,
  value: unknown,
  endpoint: ConsoleEndpointName,
  problems: ModelProblem[],
): boolean {
  if (!isPlainObject(value)) {
    model.extras['[]'] = value
    return false
  }
  const tableKeys = Object.keys(value).filter((k) => isTableLikeKey(k) && isPlainObject(value[k]))
  if (tableKeys.length === 0) {
    problems.push({ message: '数组包装内没有表对象，已按无法识别处理' })
    model.extras['[]'] = value
    return false
  }
  const [mainTable, ...restTables] = tableKeys
  if (restTables.length > 0) {
    problems.push({
      message: `数组包装内还有 ${restTables.length} 张表，请在 JSON 中处理`,
    })
  }
  const innerConfig = { ...(value[mainTable] as Record<string, unknown>) }
  const presetExtras: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (key === mainTable) {
      continue
    }
    if (restTables.includes(key)) {
      model.extraTables[key] = entry
      continue
    }
    if ((HOIST_KEYS as readonly string[]).includes(key)) {
      // 服务端只在内层缺省时才采用包装层的值，这里保持一致
      if (innerConfig[key] === undefined) {
        innerConfig[key] = entry
      }
      continue
    }
    presetExtras[key] = entry
  }
  model.shape = 'array'
  model.root = parseTableNode(mainTable, innerConfig, {
    endpoint,
    shape: 'array',
    isChild: false,
    ancestors: [mainTable],
    presetExtras,
    problems,
  }).node
  return true
}

/** `{"User[]": {...}}`：内层有同名表时取其配置，包装层键按服务端规则处理；设置主表后返回 true */
function parseArrayShorthand(
  model: RequestModel,
  name: string,
  value: Record<string, unknown>,
  endpoint: ConsoleEndpointName,
  problems: ModelProblem[],
): boolean {
  const inner = value[name]
  if (isPlainObject(inner)) {
    const innerConfig = { ...inner }
    const presetExtras: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      if (key === name) {
        continue
      }
      if ((HOIST_KEYS as readonly string[]).includes(key)) {
        if (innerConfig[key] === undefined) {
          innerConfig[key] = entry
        }
        continue
      }
      presetExtras[key] = entry
    }
    model.shape = 'array'
    model.root = parseTableNode(name, innerConfig, {
      endpoint,
      shape: 'array',
      isChild: false,
      ancestors: [name],
      presetExtras,
      problems,
    }).node
    return true
  }
  model.shape = 'array'
  model.root = parseTableNode(name, value, {
    endpoint,
    shape: 'array',
    isChild: false,
    ancestors: [name],
    problems,
  }).node
  return true
}

/** 把请求体文本解析为模型；JSON 非法或不是对象时 model 为 null */
export function parseRequest(text: string, endpoint: ConsoleEndpointName): ParsedRequest {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return { model: null, problems: [{ message: `JSON 解析失败：${(error as Error).message}` }] }
  }
  if (!isPlainObject(parsed)) {
    return { model: null, problems: [{ message: '请求体不是 JSON 对象' }] }
  }
  const problems: ModelProblem[] = []
  const model = parseTopLevel(parsed, endpoint, problems)
  return { model, problems }
}
