import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { ApijsonDesktopApi } from '@shared/desktop-api'
import {
  clampPage,
  clampPageSize,
  computeTotalPages,
  useDataStore,
} from '@renderer/stores/data-store'

const defaultAdminCall = async (method: string, params?: unknown): Promise<unknown> => {
  if (method === 'tables.list') {
    return {
      tables: [
        { name: 'Comment', rowCount: 10 },
        { name: 'User', rowCount: 8 },
        { name: 'Moment', rowCount: 15 },
      ],
    }
  }
  if (method === 'tables.schema') {
    const table = (params as { table: string }).table
    return {
      columns: [
        { name: 'id', type: 'INTEGER', primaryKey: true, autoIncrement: true, nullable: false },
        { name: `${table.toLowerCase()}_name`, type: 'TEXT', primaryKey: false, autoIncrement: false, nullable: true },
      ],
      indexes: [{ name: 'PRIMARY', columns: ['id'], unique: true }],
    }
  }
  if (method === 'data.page') {
    const pageParams = params as { table: string; page: number; pageSize: number }
    if (pageParams.table === 'User') {
      return {
        rows: [{ id: 1, name: 'Tommy' }, { id: 2, name: 'Lucky' }],
        total: 8,
        page: pageParams.page,
        pageSize: pageParams.pageSize,
      }
    }
    return {
      rows: [{ id: 1, content: '今天天气很好' }],
      total: 15,
      page: pageParams.page,
      pageSize: pageParams.pageSize,
    }
  }
  throw new Error(`意外的管理方法：${method}`)
}

const adminCall = vi.fn(defaultAdminCall)

const fakeApi = { admin: { call: adminCall } } as unknown as ApijsonDesktopApi

;(globalThis as unknown as Record<string, unknown>).window = { apijson: fakeApi }

const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('data store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    adminCall.mockReset()
    adminCall.mockImplementation(defaultAdminCall)
  })

  it('loadTables 拉取表列表并按名称排序', async () => {
    const store = useDataStore()
    const ok = await store.loadTables()
    expect(ok).toBe(true)
    expect(store.tables.map((item) => item.name)).toEqual(['Comment', 'Moment', 'User'])
    expect(store.tables.map((item) => item.rowCount)).toEqual([10, 15, 8])
    expect(store.tablesLoaded).toBe(true)
    expect(store.tablesError).toBe('')
  })

  it('行数为 null 的表保留占位状态', async () => {
    adminCall.mockImplementationOnce(async (method: string) => {
      if (method === 'tables.list') {
        return { tables: [{ name: 'BigTable', rowCount: null }] }
      }
      throw new Error(`意外的管理方法：${method}`)
    })
    const store = useDataStore()
    await store.loadTables()
    expect(store.tables).toEqual([{ name: 'BigTable', rowCount: null }])
  })

  it('loadTables 失败时记录错误', async () => {
    adminCall.mockRejectedValueOnce(new Error('服务未运行'))
    const store = useDataStore()
    const ok = await store.loadTables()
    expect(ok).toBe(false)
    expect(store.tablesError).toBe('服务未运行')
    expect(store.tablesLoaded).toBe(false)
  })

  it('分页参数计算', () => {
    expect(clampPageSize(20)).toBe(20)
    expect(clampPageSize(50)).toBe(50)
    expect(clampPageSize(100)).toBe(100)
    expect(clampPageSize(200)).toBe(200)
    expect(clampPageSize(37)).toBe(50)
    expect(clampPageSize(500)).toBe(50)
    expect(clampPageSize(0)).toBe(50)
    expect(clampPageSize(Number.NaN)).toBe(50)
    expect(computeTotalPages(0, 50)).toBe(1)
    expect(computeTotalPages(50, 50)).toBe(1)
    expect(computeTotalPages(51, 50)).toBe(2)
    expect(computeTotalPages(120, 50)).toBe(3)
    expect(computeTotalPages(-5, 50)).toBe(1)
    expect(clampPage(0, 5)).toBe(1)
    expect(clampPage(-3, 5)).toBe(1)
    expect(clampPage(1, 5)).toBe(1)
    expect(clampPage(3, 5)).toBe(3)
    expect(clampPage(9, 5)).toBe(5)
    expect(clampPage(Number.NaN, 5)).toBe(1)
  })

  it('selectTable 加载结构并按第一页拉取数据', async () => {
    const store = useDataStore()
    await store.loadTables()
    store.selectTable('User')
    expect(store.selectedTable).toBe('User')
    await flush()
    expect(adminCall).toHaveBeenCalledWith('tables.schema', { table: 'User' })
    expect(adminCall).toHaveBeenCalledWith('data.page', { table: 'User', page: 1, pageSize: 50 })
    expect(store.schema?.columns.map((column) => column.name)).toEqual(['id', 'user_name'])
    expect(store.rows).toEqual([{ id: 1, name: 'Tommy' }, { id: 2, name: 'Lucky' }])
    expect(store.total).toBe(8)
    expect(store.selectedRowCount).toBe(8)
    expect(store.dataLoading).toBe(false)
  })

  it('重复选择同一张表不重复加载', async () => {
    const store = useDataStore()
    store.selectTable('User')
    store.selectTable('User')
    await flush()
    const pageCalls = adminCall.mock.calls.filter((call) => call[0] === 'data.page')
    expect(pageCalls).toHaveLength(1)
  })

  it('setPage 与 setPageSize 触发新的分页请求', async () => {
    adminCall.mockImplementation(async (method: string, params?: unknown) => {
      if (method === 'tables.schema') {
        return { columns: [], indexes: [] }
      }
      if (method === 'data.page') {
        const pageParams = params as { page: number; pageSize: number }
        return { rows: [], total: 120, page: pageParams.page, pageSize: pageParams.pageSize }
      }
      return {}
    })
    const store = useDataStore()
    store.selectTable('User')
    await flush()
    store.setPage(2)
    await flush()
    expect(adminCall).toHaveBeenCalledWith('data.page', { table: 'User', page: 2, pageSize: 50 })
    store.setPageSize(100)
    await flush()
    expect(adminCall).toHaveBeenCalledWith('data.page', { table: 'User', page: 1, pageSize: 100 })
    expect(store.pageSize).toBe(100)
    store.setPageSize(37)
    await flush()
    expect(store.pageSize).toBe(50)
    expect(adminCall).toHaveBeenCalledWith('data.page', { table: 'User', page: 1, pageSize: 50 })
  })

  it('setPage 超出总页数时收敛到最后一页', async () => {
    adminCall.mockImplementation(async (method: string, params?: unknown) => {
      if (method === 'tables.schema') {
        return { columns: [], indexes: [] }
      }
      if (method === 'data.page') {
        const pageParams = params as { page: number; pageSize: number }
        return { rows: [{ page: pageParams.page }], total: 120, page: pageParams.page, pageSize: pageParams.pageSize }
      }
      return {}
    })
    const store = useDataStore()
    store.selectTable('User')
    await flush()
    store.setPage(99)
    await flush()
    expect(store.page).toBe(3)
    const pageCalls = adminCall.mock.calls.filter((call) => call[0] === 'data.page')
    expect(pageCalls[pageCalls.length - 1]?.[1]).toEqual({ table: 'User', page: 3, pageSize: 50 })
  })

  it('快速切换表时丢弃过期响应', async () => {
    const deferred = new Map<string, Array<(value: unknown) => void>>()
    adminCall.mockImplementation((method: string, params?: unknown) => {
      if (method === 'tables.schema') {
        return Promise.resolve({ columns: [], indexes: [] })
      }
      if (method === 'data.page') {
        const table = (params as { table: string }).table
        return new Promise((resolve) => {
          const queue = deferred.get(table) ?? []
          queue.push(resolve)
          deferred.set(table, queue)
        })
      }
      return Promise.resolve({})
    })
    const store = useDataStore()
    store.selectTable('User')
    store.selectTable('Moment')
    ;(deferred.get('Moment') ?? [])[0]?.({ rows: [{ id: 1, content: 'moment' }], total: 15, page: 1, pageSize: 50 })
    await flush()
    expect(store.selectedTable).toBe('Moment')
    expect(store.rows).toEqual([{ id: 1, content: 'moment' }])
    ;(deferred.get('User') ?? [])[0]?.({ rows: [{ id: 1, name: 'Tommy' }], total: 8, page: 1, pageSize: 50 })
    await flush()
    expect(store.rows).toEqual([{ id: 1, content: 'moment' }])
    expect(store.total).toBe(15)
    expect(store.dataLoading).toBe(false)
  })
})
