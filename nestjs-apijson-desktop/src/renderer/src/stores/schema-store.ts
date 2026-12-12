/**
 * 元数据缓存：表清单、表结构、权限矩阵（设计方案 4.7 与 7.3）。
 * 缓存按服务的监听地址失效；权限保存成功后由访问页调用 invalidate 清空。
 */

import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import type { AccessRow, TableSchema } from '@shared/admin-protocol'
import { useServerStore } from '@renderer/stores/server-store'
import {
  findForeignColumnTo,
  inferForeignKey,
  inferForeignKeyTarget,
  listChildTableCandidates,
  primaryKeyColumn,
  type ChildTableCandidate,
  type ForeignKeyRef,
} from '@renderer/services/request-model/relation-inference'

export interface SchemaTableSummary {
  name: string
  rowCount: number | null
}

/** readable 可读；denied 无权限；unconfigured 未配置权限 */
export type TablePermission = 'readable' | 'denied' | 'unconfigured'

/** 调试台身份到权限矩阵角色的对应：游客即 UNKNOWN（设计方案 5.2） */
const CONSOLE_ROLE_TO_ACCESS_ROLE: Record<string, string> = {
  GUEST: 'UNKNOWN',
  LOGIN: 'LOGIN',
  OWNER: 'OWNER',
  ADMIN: 'ADMIN',
}

export function accessRoleOfConsoleRole(role: string): string {
  return CONSOLE_ROLE_TO_ACCESS_ROLE[role] ?? role
}

/** 表目录与选表浮层共用的表名过滤，不区分大小写 */
export function filterTableSummaries(tables: SchemaTableSummary[], keyword: string): SchemaTableSummary[] {
  const key = keyword.trim().toLowerCase()
  if (!key) {
    return tables
  }
  return tables.filter((item) => item.name.toLowerCase().includes(key))
}

const toErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return String(error)
}

export const useSchemaStore = defineStore('schemaStore', () => {
  const serverStore = useServerStore()

  const serviceKey = ref('')
  const tables = ref<SchemaTableSummary[]>([])
  const accessRows = ref<AccessRow[]>([])
  const unconfiguredTables = ref<string[]>([])
  const loading = ref(false)
  const loaded = ref(false)
  const loadError = ref('')

  const schemas = ref<Record<string, TableSchema>>({})
  const schemaLoading = ref<Record<string, boolean>>({})
  const schemaErrors = ref<Record<string, string>>({})

  let loadPromise: Promise<boolean> | null = null
  let schemaPromises = new Map<string, Promise<TableSchema | null>>()

  const accessByName = computed(() => new Map(accessRows.value.map((row) => [row.name, row])))

  const tableNames = computed(() => tables.value.map((item) => item.name))

  const invalidate = (): void => {
    tables.value = []
    accessRows.value = []
    unconfiguredTables.value = []
    loaded.value = false
    loadError.value = ''
    schemas.value = {}
    schemaLoading.value = {}
    schemaErrors.value = {}
    schemaPromises = new Map()
    loadPromise = null
  }

  // 服务的监听地址变化时清空全部缓存（设计方案 7.3）
  watch(
    () => serverStore.baseUrl,
    (address) => {
      const key = address ?? ''
      if (key === serviceKey.value) {
        return
      }
      serviceKey.value = key
      invalidate()
    },
  )

  const ensureLoaded = (): Promise<boolean> => {
    if (loadPromise) {
      return loadPromise
    }
    const requestKey = serviceKey.value
    loading.value = true
    loadError.value = ''
    loadPromise = (async () => {
      try {
        const [tableResult, accessResult] = await Promise.all([
          window.apijson.admin.call('tables.list'),
          window.apijson.admin.call('access.list'),
        ])
        if (requestKey !== serviceKey.value) {
          return false
        }
        tables.value = ((tableResult as { tables: SchemaTableSummary[] }).tables)
          .map((item) => ({ name: item.name, rowCount: item.rowCount }))
          .sort((a, b) => a.name.localeCompare(b.name))
        accessRows.value = (accessResult as { rows: AccessRow[] }).rows
        unconfiguredTables.value = [...(accessResult as { unconfiguredTables: string[] }).unconfiguredTables]
        loaded.value = true
        return true
      } catch (error) {
        if (requestKey === serviceKey.value) {
          loadError.value = toErrorMessage(error)
        }
        return false
      } finally {
        if (requestKey === serviceKey.value) {
          loading.value = false
        }
        loadPromise = null
      }
    })()
    return loadPromise
  }

  const getSchema = (table: string): Promise<TableSchema | null> => {
    const cached = schemas.value[table]
    if (cached) {
      return Promise.resolve(cached)
    }
    const inFlight = schemaPromises.get(table)
    if (inFlight) {
      return inFlight
    }
    const requestKey = serviceKey.value
    const promise = (async () => {
      schemaLoading.value = { ...schemaLoading.value, [table]: true }
      try {
        const result = (await window.apijson.admin.call('tables.schema', { table })) as TableSchema
        if (requestKey !== serviceKey.value) {
          return null
        }
        schemas.value = { ...schemas.value, [table]: result }
        return result
      } catch (error) {
        if (requestKey === serviceKey.value) {
          schemaErrors.value = { ...schemaErrors.value, [table]: toErrorMessage(error) }
        }
        return null
      } finally {
        const nextLoading = { ...schemaLoading.value }
        delete nextLoading[table]
        schemaLoading.value = nextLoading
        schemaPromises.delete(table)
      }
    })()
    schemaPromises.set(table, promise)
    return promise
  }

  /** 某张表对某个调试台身份在指定操作上的权限 */
  const permissionOf = (
    table: string,
    consoleRole: string,
    operation: 'get' | 'head' | 'gets' | 'heads' | 'post' | 'put' | 'delete',
  ): TablePermission => {
    const row = accessByName.value.get(table)
    if (!row) {
      return 'unconfigured'
    }
    const role = accessRoleOfConsoleRole(consoleRole)
    return (row[operation] ?? []).includes(role) ? 'readable' : 'denied'
  }

  /** 读权限按形态判断：单对象看 get，数组看 gets */
  const canRead = (table: string, consoleRole: string, shape: 'object' | 'array'): boolean =>
    permissionOf(table, consoleRole, shape === 'array' ? 'gets' : 'get') === 'readable'

  /** 新增权限看 post */
  const canWrite = (table: string, consoleRole: string): boolean =>
    permissionOf(table, consoleRole, 'post') === 'readable'

  /** 外键推断：候选表结构未缓存时先拉取再重算 */
  const foreignKeyOf = async (column: string): Promise<ForeignKeyRef | null> => {
    if (!loaded.value) {
      await ensureLoaded()
    }
    const targetTable = inferForeignKeyTarget(column, tableNames.value)
    if (!targetTable) {
      return null
    }
    await getSchema(targetTable)
    return inferForeignKey(column, tableNames.value, (name) => schemas.value[name])
  }

  /** 拉齐全部表结构，供子表候选与连接预填使用 */
  const ensureAllSchemas = async (): Promise<void> => {
    if (!loaded.value) {
      await ensureLoaded()
    }
    await Promise.all(tableNames.value.map((name) => getSchema(name)))
  }

  /** 子表候选：同步读取已缓存的结构，未加载的表不参与 */
  const childCandidatesOf = (table: string): ChildTableCandidate[] =>
    listChildTableCandidates(table, tableNames.value, (name) => schemas.value[name])

  /** 连接页签预填：副表指向当前表的外键列 */
  const reverseForeignKeyOf = (
    candidateTable: string,
    currentTable: string,
  ): { column: string; field: string } | null =>
    findForeignColumnTo(candidateTable, currentTable, (name) => schemas.value[name])

  const primaryColumnOf = (table: string): string | null => primaryKeyColumn(schemas.value[table])

  /** 外键列的取值建议：目标表前 50 行的主键与标签列（设计方案 5.5） */
  const valueSuggestions = async (
    table: string,
  ): Promise<Array<{ value: unknown; label: string }>> => {
    try {
      const result = (await window.apijson.admin.call('data.page', {
        table,
        page: 1,
        pageSize: 50,
      })) as { rows?: Record<string, unknown>[] }
      const rows = result.rows ?? []
      if (rows.length === 0) {
        return []
      }
      const pk = primaryColumnOf(table) ?? 'id'
      const labelColumn = Object.keys(rows[0]).find(
        (key) => key !== pk && typeof rows[0][key] === 'string' && key.toLowerCase() !== 'password',
      )
      return rows.map((row) => ({
        value: row[pk],
        label: labelColumn ? `${String(row[pk])} · ${String(row[labelColumn])}` : String(row[pk]),
      }))
    } catch {
      return []
    }
  }

  return {
    serviceKey,
    tables,
    accessRows,
    unconfiguredTables,
    loading,
    loaded,
    loadError,
    schemas,
    schemaLoading,
    schemaErrors,
    tableNames,
    invalidate,
    ensureLoaded,
    getSchema,
    permissionOf,
    canRead,
    canWrite,
    foreignKeyOf,
    ensureAllSchemas,
    childCandidatesOf,
    reverseForeignKeyOf,
    primaryColumnOf,
    valueSuggestions,
  }
})
