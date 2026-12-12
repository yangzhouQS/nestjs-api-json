import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { ApijsonDesktopApi } from '@shared/desktop-api'
import type { TableSchema } from '@shared/admin-protocol'
import { accessRoleOfConsoleRole, filterTableSummaries, useSchemaStore } from '@renderer/stores/schema-store'
import { useServerStore } from '@renderer/stores/server-store'

const userSchema: TableSchema = {
  columns: [
    { name: 'id', type: 'INTEGER', primaryKey: true, autoIncrement: true, nullable: false },
    { name: 'name', type: 'TEXT', primaryKey: false, autoIncrement: false, nullable: true },
  ],
  indexes: [],
}

const commentSchema: TableSchema = {
  columns: [
    { name: 'id', type: 'INTEGER', primaryKey: true, autoIncrement: true, nullable: false },
    { name: 'userId', type: 'INTEGER', primaryKey: false, autoIncrement: false, nullable: false },
    { name: 'content', type: 'TEXT', primaryKey: false, autoIncrement: false, nullable: true },
  ],
  indexes: [],
}

const defaultAdminCall = async (method: string): Promise<unknown> => {
  if (method === 'tables.list') {
    return {
      tables: [
        { name: 'Comment', rowCount: 10 },
        { name: 'User', rowCount: 8 },
        { name: 'Privacy', rowCount: null },
      ],
    }
  }
  if (method === 'access.list') {
    return {
      rows: [
        {
          name: 'User',
          get: ['UNKNOWN', 'LOGIN', 'OWNER', 'ADMIN'],
          head: ['UNKNOWN'],
          gets: ['UNKNOWN'],
          heads: ['UNKNOWN'],
          post: ['OWNER', 'ADMIN'],
          put: ['OWNER', 'ADMIN'],
          delete: ['OWNER', 'ADMIN'],
        },
        {
          name: 'Privacy',
          get: ['OWNER', 'ADMIN'],
          head: ['OWNER', 'ADMIN'],
          gets: ['OWNER', 'ADMIN'],
          heads: ['OWNER', 'ADMIN'],
          post: ['OWNER', 'ADMIN'],
          put: ['OWNER', 'ADMIN'],
          delete: ['OWNER', 'ADMIN'],
        },
      ],
      unconfiguredTables: ['Comment'],
    }
  }
  throw new Error(`意外的管理方法：${method}`)
}

const adminCall = vi.fn(async (method: string, params?: unknown): Promise<unknown> => {
  if (method === 'tables.schema') {
    return (params as { table: string }).table === 'Comment' ? commentSchema : userSchema
  }
  return defaultAdminCall(method)
})

const fakeApi = { admin: { call: adminCall } } as unknown as ApijsonDesktopApi

;(globalThis as unknown as Record<string, unknown>).window = { apijson: fakeApi }

const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

describe('schema store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    adminCall.mockClear()
  })

  afterEach(() => {
    const server = useServerStore()
    server.status = { state: 'stopped' }
  })

  it('accessRoleOfConsoleRole 把游客映射为 UNKNOWN', () => {
    expect(accessRoleOfConsoleRole('GUEST')).toBe('UNKNOWN')
    expect(accessRoleOfConsoleRole('OWNER')).toBe('OWNER')
    expect(accessRoleOfConsoleRole('LOGIN')).toBe('LOGIN')
    expect(accessRoleOfConsoleRole('ADMIN')).toBe('ADMIN')
  })

  it('filterTableSummaries 不区分大小写过滤表名', () => {
    const tables = [
      { name: 'User', rowCount: 1 },
      { name: 'app_item', rowCount: 2 },
    ]
    expect(filterTableSummaries(tables, '')).toHaveLength(2)
    expect(filterTableSummaries(tables, '  ')).toHaveLength(2)
    expect(filterTableSummaries(tables, 'user')).toEqual([{ name: 'User', rowCount: 1 }])
    expect(filterTableSummaries(tables, 'APP')).toEqual([{ name: 'app_item', rowCount: 2 }])
    expect(filterTableSummaries(tables, 'Moment')).toEqual([])
  })

  it('ensureLoaded 拉取表清单与权限矩阵并排序', async () => {
    const store = useSchemaStore()
    const ok = await store.ensureLoaded()
    expect(ok).toBe(true)
    expect(store.tables.map((item) => item.name)).toEqual(['Comment', 'Privacy', 'User'])
    expect(store.tables.find((item) => item.name === 'Privacy')?.rowCount).toBeNull()
    expect(store.accessRows).toHaveLength(2)
    expect(store.unconfiguredTables).toEqual(['Comment'])
    expect(store.loaded).toBe(true)
    expect(store.loadError).toBe('')
    expect(adminCall).toHaveBeenCalledTimes(2)
  })

  it('并发调用 ensureLoaded 只请求一次', async () => {
    const store = useSchemaStore()
    await Promise.all([store.ensureLoaded(), store.ensureLoaded(), store.ensureLoaded()])
    expect(adminCall).toHaveBeenCalledTimes(2)
  })

  it('getSchema 按表缓存，并发去重', async () => {
    const store = useSchemaStore()
    await store.ensureLoaded()
    adminCall.mockClear()
    const [a, b] = await Promise.all([store.getSchema('User'), store.getSchema('User')])
    expect(a).toEqual(userSchema)
    expect(b).toEqual(userSchema)
    expect(adminCall).toHaveBeenCalledTimes(1)
    const again = await store.getSchema('User')
    expect(again).toEqual(userSchema)
    expect(adminCall).toHaveBeenCalledTimes(1)
    const comment = await store.getSchema('Comment')
    expect(comment).toEqual(commentSchema)
  })

  it('权限判断：游客看 UNKNOWN，读按形态看 get/gets，写看 post', async () => {
    const store = useSchemaStore()
    await store.ensureLoaded()
    expect(store.permissionOf('User', 'GUEST', 'get')).toBe('readable')
    expect(store.permissionOf('User', 'GUEST', 'post')).toBe('denied')
    expect(store.permissionOf('User', 'OWNER', 'post')).toBe('readable')
    expect(store.canRead('User', 'GUEST', 'object')).toBe(true)
    expect(store.canRead('User', 'GUEST', 'array')).toBe(true)
    expect(store.canWrite('User', 'GUEST')).toBe(false)
    expect(store.canWrite('User', 'OWNER')).toBe(true)
    expect(store.canRead('Privacy', 'GUEST', 'object')).toBe(false)
    expect(store.canRead('Privacy', 'OWNER', 'object')).toBe(true)
    expect(store.permissionOf('Comment', 'GUEST', 'get')).toBe('unconfigured')
    expect(store.permissionOf('Missing', 'GUEST', 'get')).toBe('unconfigured')
  })

  it('服务地址变化时清空缓存并重新加载', async () => {
    const store = useSchemaStore()
    const server = useServerStore()
    server.status = { state: 'running', baseUrl: 'http://127.0.0.1:9377' }
    await flush()
    await store.ensureLoaded()
    expect(store.loaded).toBe(true)
    await store.getSchema('User')
    adminCall.mockClear()

    server.status = { state: 'running', baseUrl: 'http://127.0.0.1:13306' }
    await flush()
    expect(store.loaded).toBe(false)
    expect(store.tables).toEqual([])
    expect(store.schemas.User).toBeUndefined()
    expect(store.serviceKey).toBe('http://127.0.0.1:13306')

    await store.ensureLoaded()
    expect(adminCall).toHaveBeenCalledTimes(2)
  })

  it('invalidate 清空全部缓存，权限保存后调用可触发重拉', async () => {
    const store = useSchemaStore()
    await store.ensureLoaded()
    await store.getSchema('User')
    adminCall.mockClear()
    store.invalidate()
    expect(store.loaded).toBe(false)
    expect(store.tables).toEqual([])
    expect(store.schemas.User).toBeUndefined()
    expect(store.accessRows).toEqual([])
    await store.ensureLoaded()
    expect(adminCall).toHaveBeenCalledTimes(2)
  })

  it('foreignKeyOf 等到候选表结构后给出指向', async () => {
    const store = useSchemaStore()
    await store.ensureLoaded()
    const ref = await store.foreignKeyOf('userId')
    expect(ref).toEqual({ column: 'userId', targetTable: 'User', targetField: 'id' })
    expect(await store.foreignKeyOf('content')).toBeNull()
    await store.getSchema('Comment')
    expect(store.primaryColumnOf('Comment')).toBe('id')
    expect(store.childCandidatesOf('User').map((item) => item.table)).toEqual(['Comment'])
  })

  it('ensureAllSchemas 拉齐全部表结构后子表候选可用', async () => {
    const store = useSchemaStore()
    await store.ensureAllSchemas()
    expect(store.childCandidatesOf('User')).toEqual([{ table: 'Comment', column: 'userId' }])
    expect(store.reverseForeignKeyOf('Comment', 'User')).toEqual({ column: 'userId', field: 'id' })
    expect(store.reverseForeignKeyOf('User', 'User')).toBeNull()
  })

  it('加载失败时记录原因并返回 false', async () => {
    adminCall.mockImplementation(async () => {
      throw new Error('服务未运行')
    })
    const store = useSchemaStore()
    const ok = await store.ensureLoaded()
    expect(ok).toBe(false)
    expect(store.loaded).toBe(false)
    expect(store.loadError).toBe('服务未运行')
    expect(store.loading).toBe(false)
  })

  it('表结构加载失败按表记录原因', async () => {
    const store = useSchemaStore()
    await store.ensureLoaded()
    adminCall.mockImplementationOnce(async (method: string, params?: unknown) => {
      if (method === 'tables.schema' && (params as { table: string }).table === 'Moment') {
        throw new Error('表不存在')
      }
      return userSchema
    })
    const result = await store.getSchema('Moment')
    expect(result).toBeNull()
    expect(store.schemaErrors.Moment).toBe('表不存在')
    expect(store.schemaLoading.Moment).toBeUndefined()
  })
})
