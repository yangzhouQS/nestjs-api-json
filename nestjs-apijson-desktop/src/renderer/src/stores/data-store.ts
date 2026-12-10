import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { DataPageResult, TableSchema } from '@shared/admin-protocol'

export interface TableSummary {
  name: string
  rowCount: number | null
}

export const DATA_PAGE_SIZES = [20, 50, 100, 200]

export const DEFAULT_DATA_PAGE_SIZE = 50

const MAX_PAGE_SIZE = 200

export const clampPageSize = (size: number): number => {
  if (!Number.isFinite(size) || size <= 0) return DEFAULT_DATA_PAGE_SIZE
  const normalized = Math.floor(size)
  if (DATA_PAGE_SIZES.includes(normalized)) return normalized
  return DEFAULT_DATA_PAGE_SIZE
}

export const computeTotalPages = (total: number, pageSize: number): number => {
  const size = clampPageSize(pageSize)
  if (!Number.isFinite(total) || total <= 0) return 1
  return Math.max(1, Math.ceil(total / size))
}

export const clampPage = (page: number, totalPages: number): number => {
  if (!Number.isFinite(page) || page < 1) return 1
  return Math.min(Math.floor(page), Math.max(1, totalPages))
}

const toErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return String(error)
}

export const useDataStore = defineStore('dataStore', () => {
  const tables = ref<TableSummary[]>([])
  const tablesLoading = ref(false)
  const tablesError = ref('')
  const tablesLoaded = ref(false)

  const selectedTable = ref<string | null>(null)

  const schema = ref<TableSchema | null>(null)
  const schemaLoading = ref(false)
  const schemaError = ref('')

  const rows = ref<Record<string, unknown>[]>([])
  const total = ref(0)
  const page = ref(1)
  const pageSize = ref(DEFAULT_DATA_PAGE_SIZE)
  const dataLoading = ref(false)
  const dataError = ref('')

  const totalPages = computed(() => computeTotalPages(total.value, pageSize.value))

  const selectedRowCount = computed(() => {
    const found = tables.value.find((item) => item.name === selectedTable.value)
    return found ? found.rowCount : null
  })

  const loadTables = async (): Promise<boolean> => {
    if (tablesLoading.value) return false
    tablesLoading.value = true
    tablesError.value = ''
    try {
      const result = await window.apijson.admin.call('tables.list')
      tables.value = result.tables
        .map((item) => ({ name: item.name, rowCount: item.rowCount }))
        .sort((a, b) => a.name.localeCompare(b.name))
      tablesLoaded.value = true
      return true
    } catch (error) {
      tablesError.value = toErrorMessage(error)
      return false
    } finally {
      tablesLoading.value = false
    }
  }

  let schemaRequestId = 0
  let dataRequestId = 0

  const loadSchema = async (): Promise<void> => {
    const table = selectedTable.value
    if (!table) return
    const requestId = ++schemaRequestId
    schemaLoading.value = true
    schemaError.value = ''
    try {
      const result = await window.apijson.admin.call('tables.schema', { table })
      if (requestId !== schemaRequestId || selectedTable.value !== table) return
      schema.value = result
    } catch (error) {
      if (requestId !== schemaRequestId || selectedTable.value !== table) return
      schemaError.value = toErrorMessage(error)
    } finally {
      if (requestId === schemaRequestId) schemaLoading.value = false
    }
  }

  const loadPage = async (targetPage: number): Promise<void> => {
    const table = selectedTable.value
    if (!table) return
    const requestId = ++dataRequestId
    const normalizedPage = clampPage(targetPage, computeTotalPages(total.value, pageSize.value))
    page.value = normalizedPage
    dataLoading.value = true
    dataError.value = ''
    try {
      const result: DataPageResult = await window.apijson.admin.call('data.page', {
        table,
        page: normalizedPage,
        pageSize: pageSize.value,
      })
      if (requestId !== dataRequestId || selectedTable.value !== table) return
      rows.value = result.rows
      total.value = result.total
      page.value = result.page
      pageSize.value = Math.min(result.pageSize, MAX_PAGE_SIZE)
    } catch (error) {
      if (requestId !== dataRequestId || selectedTable.value !== table) return
      dataError.value = toErrorMessage(error)
    } finally {
      if (requestId === dataRequestId) dataLoading.value = false
    }
  }

  const selectTable = (name: string): void => {
    if (!name || selectedTable.value === name) return
    selectedTable.value = name
    schema.value = null
    schemaError.value = ''
    rows.value = []
    total.value = 0
    page.value = 1
    dataError.value = ''
    void loadSchema()
    void loadPage(1)
  }

  const setPage = (nextPage: number): void => {
    if (!selectedTable.value) return
    const normalized = clampPage(nextPage, totalPages.value)
    if (normalized === page.value && !dataLoading.value) return
    void loadPage(normalized)
  }

  const setPageSize = (nextSize: number): void => {
    const normalized = clampPageSize(nextSize)
    if (normalized === pageSize.value) return
    pageSize.value = normalized
    page.value = 1
    if (selectedTable.value) void loadPage(1)
  }

  return {
    tables,
    tablesLoading,
    tablesError,
    tablesLoaded,
    selectedTable,
    selectedRowCount,
    schema,
    schemaLoading,
    schemaError,
    rows,
    total,
    page,
    pageSize,
    totalPages,
    dataLoading,
    dataError,
    loadTables,
    selectTable,
    setPage,
    setPageSize,
  }
})
