/** 请求模型层入口：类型、运算符目录、解析与序列化 */

export type {
  ColumnPick,
  ConditionRow,
  ConsoleEndpointName,
  DataFieldRow,
  DataRow,
  JoinType,
  ModelProblem,
  OperatorId,
  OrderItem,
  ParsedRequest,
  ReferenceLink,
  RelationItem,
  RequestModel,
  RequestShape,
  TableNode,
} from './types'
export { OPERATOR_CATALOG, buildConditionKey, isCatalogOperatorId, recognizeOperator } from './operator-catalog'
export type { OperatorDef, RecognizedKey } from './operator-catalog'
export {
  controlValueToJson,
  inferValueKind,
  parseControlText,
  valueToControlText,
} from './column-types'
export type { ControlValueParse, ValueKind } from './column-types'
export { createEmptyTableNode, parseRequest } from './parse-request'
export { serializeRequest } from './serialize-request'
export {
  findForeignColumnTo,
  findTableName,
  inferForeignKey,
  inferForeignKeyTarget,
  listChildTableCandidates,
  normalizeIdentifier,
  primaryKeyColumn,
} from './relation-inference'
export type { ChildTableCandidate, ForeignKeyRef } from './relation-inference'
