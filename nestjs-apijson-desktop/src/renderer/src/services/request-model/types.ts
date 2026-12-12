/** 请求模型共享类型：构建器与服务端语法的对应关系见设计方案 4.3、4.4 */

export type ConsoleEndpointName =
  | 'get'
  | 'gets'
  | 'head'
  | 'heads'
  | 'post'
  | 'put'
  | 'delete'
  | 'crud'

export type RequestShape = 'object' | 'array' | 'batch' | 'none'

export type OperatorId =
  | 'eq'
  | 'ne'
  | 'isNull'
  | 'notNull'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'like'
  | 'regexp'
  | 'between'
  | 'notBetween'
  | 'in'
  | 'notIn'

export interface ColumnPick {
  /** 纯列名，或 JOIN 场景的 `表.列` */
  expression: string
  alias?: string
}

export interface ConditionRow {
  /** 行的唯一标识，界面用它定位，不进入 JSON */
  id: string
  column: string
  operator: OperatorId
  value: unknown
}

export interface OrderItem {
  expression: string
  direction: 'asc' | 'desc'
}

/** 写入的一个字段：序列化后是配置里的一个普通键 */
export interface DataFieldRow {
  id: string
  column: string
  value: unknown
}

/** 批量写入的一行 */
export interface DataRow {
  id: string
  fields: DataFieldRow[]
}

export interface ReferenceLink {
  /** 子表里承担关联的列 */
  column: string
  /** 父表里被引用的列 */
  field: string
}

export type JoinType = 'APP' | 'LEFT' | 'INNER' | 'RIGHT' | 'FULL'

export type RelationItem =
  /** 子表：配置在主表对象内部 */
  | { kind: 'child'; table: string; node: TableNode; link?: ReferenceLink }
  /** 连接：配置在 @join 里 */
  | { kind: 'join'; type: JoinType; table: string; mainField: string; field: string }

export interface TableNode {
  table: string
  shape: 'object' | 'array'
  /** 字段选择：mode 为 all 时不生成 @column。读取请求用它选返回的列；更新请求用它选要修改的列 */
  fields: { mode: 'all' | 'explicit'; picks: ColumnPick[] }
  conditions: ConditionRow[]
  /** 写入的数据字段：新增与更新使用，读取请求里恒为空数组 */
  data: DataFieldRow[]
  order: OrderItem[]
  /** 仅数组形态使用；未填的项不生成 */
  paging: { count?: number; page?: number }
  relations: RelationItem[]
  /** 构建器不认识、但必须原样保留的键 */
  extras: Record<string, unknown>
  /** 构建器不认识的关联写法，序列化时合并回 @join */
  extraJoins: string[]
  /** 构建器不认识的列表达式，序列化时合并回 @column */
  extraColumns: string[]
}

export interface RequestModel {
  shape: RequestShape
  root: TableNode | null
  /** 批量写入的行，仅 shape 为 batch 时使用 */
  rows: DataRow[]
  /** 顶层未被识别的键 */
  extras: Record<string, unknown>
  /** 顶层除主表以外的其它表 */
  extraTables: Record<string, unknown>
}

export interface ModelProblem {
  message: string
}

export interface ParsedRequest {
  /** JSON 有语法错误或端点不支持时为 null */
  model: RequestModel | null
  problems: ModelProblem[]
}
