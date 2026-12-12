/**
 * 构建器状态：持有请求模型、当前节点与未完成行数，负责两个同步方向（设计方案 4.1、4.2）。
 * 请求体文本是唯一事实来源：构建器的每次改动立即写回文本；
 * 文本被其他途径改动时模型整体重建；模型里不在文本里的内容不参与发送。
 */

import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  createEmptyTableNode,
  parseRequest,
  serializeRequest,
} from '@renderer/services/request-model'
import type {
  ChildTableCandidate,
  ConditionRow,
  ConsoleEndpointName,
  DataFieldRow,
  DataRow,
  JoinType,
  ModelProblem,
  OrderItem,
  ReferenceLink,
  RequestModel,
  RelationItem,
  TableNode,
} from '@renderer/services/request-model'
import { useConsoleStore, type ConsoleEndpoint } from './console-store'

const READ_ENDPOINTS: ConsoleEndpointName[] = ['get', 'gets', 'head', 'heads']

const cloneModel = (model: RequestModel): RequestModel => JSON.parse(JSON.stringify(model)) as RequestModel

const emptyModel = (): RequestModel => ({ shape: 'none', root: null, rows: [], extras: {}, extraTables: {} })

/** 端点对应的主表形态（设计方案 4.6） */
export function defaultShapeForEndpoint(endpoint: ConsoleEndpointName): 'object' | 'array' {
  return endpoint === 'gets' || endpoint === 'heads' ? 'array' : 'object'
}

/** 形态切换联动的端点：单对象对应 get/head，数组对应 gets/heads */
export function linkedEndpoint(endpoint: ConsoleEndpoint, shape: 'object' | 'array'): ConsoleEndpoint {
  if (endpoint !== 'get' && endpoint !== 'head' && endpoint !== 'gets' && endpoint !== 'heads') {
    return endpoint
  }
  if (shape === 'array') {
    return endpoint === 'get' ? 'gets' : 'heads'
  }
  return endpoint === 'gets' ? 'get' : 'head'
}

let conditionSeq = 0
let dataSeq = 0
let rowSeq = 0

export const useBuilderStore = defineStore('builderStore', () => {
  const consoleStore = useConsoleStore()

  const model = ref<RequestModel>(emptyModel())
  const problems = ref<ModelProblem[]>([])
  /** JSON 有语法错误或不是对象时为 true，此时保留上一次的模型并禁用构建器 */
  const parseInvalid = ref(false)
  /** 当前编辑的节点路径（主表到子表的表名序列） */
  const activePath = ref<string[]>([])
  /** 外部文本重建模型的次数，组件据此重建本地草稿 */
  const revision = ref(0)
  /** 构建器改写过 JSON 且用户尚未查看 JSON 标签 */
  const jsonDirty = ref(false)

  let lastSyncedText = consoleStore.bodyText

  const resolveNode = (path: string[]): TableNode | null => {
    let node = model.value.root
    if (!node || path.length === 0 || path[0] !== node.table) {
      return null
    }
    for (let index = 1; index < path.length; index += 1) {
      if (!node) {
        return null
      }
      const relation: RelationItem | undefined = node.relations.find(
        (item) => item.kind === 'child' && item.table === path[index],
      )
      if (!relation || relation.kind !== 'child') {
        return null
      }
      node = relation.node
    }
    return node
  }

  const currentNode = computed<TableNode | null>(() => {
    const resolved = resolveNode(activePath.value)
    return resolved ?? model.value.root
  })

  const setCurrentPath = (path: string[]): void => {
    activePath.value = [...path]
  }

  const syncFromText = (): void => {
    const text = consoleStore.bodyText
    lastSyncedText = text
    const result = parseRequest(text, consoleStore.endpoint)
    if (result.model === null) {
      parseInvalid.value = true
      problems.value = result.problems
    } else {
      parseInvalid.value = false
      problems.value = result.problems
      model.value = result.model
    }
    if (!resolveNode(activePath.value)) {
      activePath.value = model.value.root ? [model.value.root.table] : []
    }
    revision.value += 1
  }

  const writeBack = (): void => {
    const text = serializeRequest(model.value, consoleStore.endpoint)
    lastSyncedText = text
    consoleStore.setBodyText(text)
    jsonDirty.value = true
  }

  /** 端点与形态联动（设计方案 4.6）：单对象对应 get/head，数组对应 gets/heads，写入端点不接受数组包装 */
  const conformShapeToEndpoint = (): void => {
    if (parseInvalid.value || !model.value.root) {
      return
    }
    const endpoint = consoleStore.endpoint
    if (model.value.shape === 'batch' || model.value.shape === 'none') {
      return
    }
    let target: 'object' | 'array' | null = null
    if (endpoint === 'get' || endpoint === 'head') {
      target = 'object'
    } else if (endpoint === 'gets' || endpoint === 'heads') {
      target = 'array'
    } else if (model.value.shape === 'array') {
      target = 'object'
    }
    if (!target || model.value.shape === target) {
      return
    }
    model.value.shape = target
    if (model.value.root) {
      model.value.root.shape = target
      // 分页仅数组形态使用；展开成单对象后不保留旧的 count/page
      if (target === 'object') {
        model.value.root.paging = {}
      }
    }
    writeBack()
  }

  /**
   * 端点在界面上被切换（端点选择器、形态切换）时调用：
   * 按新端点重新解析，并让形态跟随端点。历史回填与应用示例不调用它，文本保持原样
   */
  const conformToEndpoint = (): void => {
    syncFromText()
    conformShapeToEndpoint()
  }

  /** 应用一次构建器变更：克隆模型 → 变更 → 序列化写回文本（写回后不触发重新解析） */
  const apply = (mutate: (draft: RequestModel) => void): void => {
    if (parseInvalid.value) {
      return
    }
    const draft = cloneModel(model.value)
    mutate(draft)
    model.value = draft
    writeBack()
  }

  const mutateNode = (path: string[], mutate: (node: TableNode) => void): void => {
    apply((draft) => {
      const node = draft.root
      if (!node) {
        return
      }
      let current = node
      for (let index = 1; index < path.length; index += 1) {
        const relation = current.relations.find(
          (item) => item.kind === 'child' && item.table === path[index],
        )
        if (!relation || relation.kind !== 'child') {
          return
        }
        current = relation.node
      }
      mutate(current)
    })
  }

  /** 从表目录选表：没有主表时设为主表，已有主表时更换并清空该节点内容（确认由界面负责） */
  const selectRootTable = (table: string): void => {
    if (parseInvalid.value || !table) {
      return
    }
    const shape = defaultShapeForEndpoint(consoleStore.endpoint)
    apply((draft) => {
      draft.shape = shape
      draft.root = createEmptyTableNode(table, shape)
      draft.rows = []
    })
    setCurrentPath([table])
  }

  const replaceConditions = (path: string[], rows: Array<{ column: string; operator: ConditionRow['operator']; value: unknown }>): void => {
    mutateNode(path, (node) => {
      node.conditions = rows.map((row) => {
        conditionSeq += 1
        return { id: `cond-${conditionSeq.toString(36)}`, column: row.column, operator: row.operator, value: row.value }
      })
    })
  }

  const replaceOrders = (path: string[], items: OrderItem[]): void => {
    mutateNode(path, (node) => {
      node.order = items.map((item) => ({ ...item }))
    })
  }

  const setPaging = (path: string, patch: { count?: number; page?: number }): void => {
    mutateNode([path], (node) => {
      node.paging = { ...node.paging, ...patch }
      for (const key of ['count', 'page'] as const) {
        if (node.paging[key] === undefined) {
          delete node.paging[key]
        }
      }
    })
  }

  const setFieldsExplicit = (path: string[], expressions: string[]): void => {
    mutateNode(path, (node) => {
      node.fields = { mode: 'explicit', picks: expressions.map((expression) => ({ expression })) }
    })
  }

  const setFieldsAll = (path: string[]): void => {
    mutateNode(path, (node) => {
      node.fields = { mode: 'all', picks: [] }
    })
  }

  const addChildRelation = (
    path: string[],
    candidate: ChildTableCandidate,
    field: string,
  ): void => {
    mutateNode(path, (node) => {
      if (node.relations.some((item) => item.kind === 'child' && item.table === candidate.table)) {
        return
      }
      node.relations.push({
        kind: 'child',
        table: candidate.table,
        link: { column: candidate.column, field },
        node: createEmptyTableNode(candidate.table, 'array'),
      })
    })
    setCurrentPath([...path, candidate.table])
  }

  const addJoinRelation = (path: string[], type: JoinType, table: string, mainField: string, field: string): void => {
    mutateNode(path, (node) => {
      if (node.relations.some((item) => item.kind === 'join' && item.table === table)) {
        return
      }
      node.relations.push({ kind: 'join', type, table, mainField, field })
    })
  }

  const updateJoinRelation = (path: string[], table: string, patch: { type?: JoinType; mainField?: string; field?: string }): void => {
    mutateNode(path, (node) => {
      const relation = node.relations.find((item) => item.kind === 'join' && item.table === table)
      if (!relation || relation.kind !== 'join') {
        return
      }
      if (patch.type !== undefined) relation.type = patch.type
      if (patch.mainField !== undefined) relation.mainField = patch.mainField
      if (patch.field !== undefined) relation.field = patch.field
    })
  }

  const updateChildLink = (path: string[], table: string, link: ReferenceLink): void => {
    mutateNode(path, (node) => {
      const relation = node.relations.find((item) => item.kind === 'child' && item.table === table)
      if (!relation || relation.kind !== 'child') {
        return
      }
      relation.link = { ...link }
    })
  }

  /** 删除关联；删除子表连带删除它的节点（界面在删除带子表的关联前弹确认） */
  const removeRelation = (path: string[], table: string): void => {
    mutateNode(path, (node) => {
      node.relations = node.relations.filter((item) => item.table !== table)
    })
    if (activePath.value.length > 1 && activePath.value[activePath.value.length - 1] === table) {
      setCurrentPath(activePath.value.slice(0, -1))
    }
  }

  const replaceDataFields = (fields: Array<{ column: string; value: unknown }>): void => {
    apply((draft) => {
      if (!draft.root) {
        return
      }
      draft.root.data = fields.map((field) => {
        dataSeq += 1
        return { id: `data-${dataSeq.toString(36)}`, column: field.column, value: field.value }
      })
    })
  }

  const replaceRows = (rows: Array<Array<{ column: string; value: unknown }>>): void => {
    apply((draft) => {
      if (!draft.root) {
        return
      }
      draft.shape = 'batch'
      draft.root.shape = 'array'
      draft.rows = rows.map((fields) => ({
        id: (() => {
          rowSeq += 1
          return `row-${rowSeq.toString(36)}`
        })(),
        fields: fields.map((field) => {
          dataSeq += 1
          return { id: `data-${dataSeq.toString(36)}`, column: field.column, value: field.value }
        }) as DataFieldRow[],
      })) as DataRow[]
    })
  }

  const setBatchRowCount = (count: number): void => {
    apply((draft) => {
      if (!draft.root) {
        return
      }
      const next = Math.max(1, Math.min(50, Math.floor(count)))
      if (draft.rows.length === next) {
        return
      }
      draft.shape = next > 1 ? 'batch' : 'object'
      draft.root.shape = next > 1 ? 'array' : 'object'
      if (draft.rows.length < next) {
        const columns = draft.rows[0]?.fields.map((field) => field.column) ?? []
        while (draft.rows.length < next) {
          rowSeq += 1
          draft.rows.push({
            id: `row-${rowSeq.toString(36)}`,
            fields: columns.map((column) => {
              dataSeq += 1
              return { id: `data-${dataSeq.toString(36)}`, column, value: '' }
            }),
          })
        }
      }
      draft.rows = draft.rows.slice(0, next)
    })
  }

  const replaceRowFields = (rowIndex: number, fields: Array<{ column: string; value: unknown }>): void => {
    apply((draft) => {
      const row = draft.rows[rowIndex]
      if (!row) {
        return
      }
      row.fields = fields.map((field) => {
        dataSeq += 1
        return { id: `data-${dataSeq.toString(36)}`, column: field.column, value: field.value }
      })
    })
  }

  // ---------- 未完成行数 ----------
  const pendingCounts = ref<Record<string, number>>({})

  const pendingTotal = computed(() =>
    Object.values(pendingCounts.value).reduce((sum, count) => sum + count, 0),
  )

  const setPending = (source: string, count: number): void => {
    const next = { ...pendingCounts.value }
    if (count > 0) {
      next[source] = count
    } else {
      delete next[source]
    }
    pendingCounts.value = next
    consoleStore.setBuilderPending(pendingTotal.value)
  }

  // ---------- 同步入口 ----------
  watch(
    () => consoleStore.bodyText,
    (text) => {
      if (text === lastSyncedText) {
        return
      }
      jsonDirty.value = false
      syncFromText()
    },
  )

  watch(
    () => consoleStore.endpoint,
    () => {
      syncFromText()
    },
  )

  // ---------- 构建器可用状态（设计方案 5.3 空状态表） ----------
  const builderUnavailableReason = computed<string | null>(() => {
    if (parseInvalid.value) {
      return 'JSON 有语法错误，请到 JSON 标签页修正'
    }
    const endpoint = consoleStore.endpoint
    if (endpoint === 'crud') {
      return 'crud 端点支持在一个请求里混合读写，请直接编辑 JSON'
    }
    if (!model.value.root) {
      return '从左侧表目录选择一张表开始'
    }
    if (model.value.shape === 'none') {
      return '当前请求无法识别，请在 JSON 中调整'
    }
    if (READ_ENDPOINTS.includes(endpoint) && model.value.shape === 'batch') {
      return '当前请求是批量写入，不适用于读取端点'
    }
    if (!READ_ENDPOINTS.includes(endpoint) && model.value.shape === 'array') {
      return '当前请求是数组写法，不适用于写入端点'
    }
    return null
  })

  const builderUsable = computed(() => builderUnavailableReason.value === null)

  // 初始解析一次，保证模型与现有文本一致
  syncFromText()

  return {
    model,
    problems,
    parseInvalid,
    activePath,
    revision,
    jsonDirty,
    currentNode,
    pendingTotal,
    builderUnavailableReason,
    builderUsable,
    resolveNode,
    setCurrentPath,
    syncFromText,
    conformToEndpoint,
    apply,
    selectRootTable,
    replaceConditions,
    replaceOrders,
    setPaging,
    setFieldsExplicit,
    setFieldsAll,
    addChildRelation,
    addJoinRelation,
    updateJoinRelation,
    updateChildLink,
    removeRelation,
    replaceDataFields,
    replaceRows,
    setBatchRowCount,
    replaceRowFields,
    setPending,
    markJsonViewed: () => {
      jsonDirty.value = false
    },
  }
})

