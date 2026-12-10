import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { ApijsonDesktopApi } from '@shared/desktop-api'
import { ACCESS_TABLE_MISSING, type AccessRow } from '@shared/admin-protocol'
import { useAccessStore } from '@renderer/stores/access-store'

const makeRow = (name: string, overrides: Partial<AccessRow> = {}): AccessRow => ({
  id: name.length,
  name,
  alias: '',
  get: ['UNKNOWN', 'LOGIN'],
  head: [],
  gets: ['LOGIN'],
  heads: [],
  post: [],
  put: [],
  delete: [],
  fakeDelete: null,
  ...overrides,
})

const userRow = makeRow('User', { id: 1 })
const momentRow = makeRow('Moment', { id: 2 })

const defaultAdminCall = async (method: string, params?: unknown): Promise<unknown> => {
  if (method === 'access.list') {
    return { rows: [userRow, momentRow].map((row) => ({ ...row })), unconfiguredTables: [] }
  }
  if (method === 'access.save') {
    return { ok: true, appliedAt: Date.now() }
  }
  if (method === 'access.resetDefaults') {
    return { ok: true }
  }
  if (method === 'system.initSchema') {
    return { created: ['access'], seeded: ['access'] }
  }
  throw new Error(`意外的管理方法：${method}（参数：${JSON.stringify(params ?? null)}）`)
}

const adminCall = vi.fn(defaultAdminCall)

const fakeApi = { admin: { call: adminCall } } as unknown as ApijsonDesktopApi

;(globalThis as unknown as Record<string, unknown>).window = { apijson: fakeApi }

describe('access store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    adminCall.mockReset()
    adminCall.mockImplementation(defaultAdminCall)
  })

  it('load 拉取配置生成草稿，初始不脏', async () => {
    const store = useAccessStore()
    const ok = await store.load()
    expect(ok).toBe(true)
    expect(adminCall).toHaveBeenCalledWith('access.list')
    expect(store.rows.map((row) => row.name)).toEqual(['User', 'Moment'])
    expect(store.rows[0].get).toEqual(['UNKNOWN', 'LOGIN'])
    expect(store.dirty).toBe(false)
    expect(store.changedRows).toHaveLength(0)
    expect(store.loaded).toBe(true)
    expect(store.accessTableMissing).toBe(false)
  })

  it('修改单元格后 dirty 为真且能定位变更', async () => {
    const store = useAccessStore()
    await store.load()
    store.setRoles('User', 'get', ['LOGIN', 'UNKNOWN', 'ADMIN'])
    expect(store.rows.find((row) => row.name === 'User')?.get).toEqual(['UNKNOWN', 'LOGIN', 'ADMIN'])
    expect(store.dirty).toBe(true)
    expect(store.changedRows.map((row) => row.name)).toEqual(['User'])
    expect(store.isCellChanged('User', 'get')).toBe(true)
    expect(store.isCellChanged('User', 'post')).toBe(false)
    expect(store.isCellChanged('Moment', 'get')).toBe(false)
  })

  it('保存调用 access.save 且载荷正确，保存后重新拉取并清除脏状态', async () => {
    const store = useAccessStore()
    await store.load()
    store.setRoles('Moment', 'gets', ['UNKNOWN', 'LOGIN'])
    store.removeRow('User')
    const ok = await store.save()
    expect(ok).toBe(true)
    expect(adminCall).toHaveBeenCalledWith('access.save', {
      upsert: [expect.objectContaining({ id: 2, name: 'Moment', gets: ['UNKNOWN', 'LOGIN'] })],
      remove: ['User'],
    })
    const listCalls = adminCall.mock.calls.filter((call) => call[0] === 'access.list')
    expect(listCalls).toHaveLength(2)
    expect(store.dirty).toBe(false)
    expect(store.removedNames).toEqual([])
    expect(store.rows.map((row) => row.name)).toEqual(['User', 'Moment'])
  })

  it('本地校验失败时不调用保存接口并记录原因', async () => {
    const store = useAccessStore()
    await store.load()
    store.setAlias('User', 'bad alias!')
    const ok = await store.save()
    expect(ok).toBe(false)
    expect(adminCall.mock.calls.some((call) => call[0] === 'access.save')).toBe(false)
    expect(store.validationErrors.some((item) => item.includes('别名不合法'))).toBe(true)
  })

  it('保存接口失败时记录错误且不清脏状态', async () => {
    const store = useAccessStore()
    await store.load()
    store.setRoles('User', 'get', [])
    adminCall.mockImplementation(async (method: string) => {
      if (method === 'access.list') {
        return { rows: [userRow, momentRow].map((row) => ({ ...row })), unconfiguredTables: [] }
      }
      if (method === 'access.save') {
        throw new Error('角色必须是 UNKNOWN/LOGIN/CONTACT/CIRCLE/OWNER/ADMIN 之一')
      }
      throw new Error(`意外的管理方法：${method}`)
    })
    const ok = await store.save()
    expect(ok).toBe(false)
    expect(store.saveError).toContain('角色必须')
    expect(store.dirty).toBe(true)
  })

  it('放弃修改回到原始数据', async () => {
    const store = useAccessStore()
    await store.load()
    store.setRoles('User', 'get', [])
    store.setAlias('User', 'x')
    store.removeRow('Moment')
    expect(store.dirty).toBe(true)
    store.discard()
    expect(store.dirty).toBe(false)
    expect(store.rows.map((row) => row.name)).toEqual(['User', 'Moment'])
    expect(store.rows.find((row) => row.name === 'User')?.get).toEqual(['UNKNOWN', 'LOGIN'])
    expect(store.rows.find((row) => row.name === 'User')?.alias).toBe('')
  })

  it('权限表缺失时标记状态，initSchema 后重新拉取成功', async () => {
    adminCall.mockImplementation(async (method: string) => {
      if (method === 'access.list') {
        throw Object.assign(new Error('权限表不存在'), { code: ACCESS_TABLE_MISSING })
      }
      if (method === 'system.initSchema') {
        return { created: ['access'], seeded: ['access'] }
      }
      throw new Error(`意外的管理方法：${method}`)
    })
    const store = useAccessStore()
    const first = await store.load()
    expect(first).toBe(false)
    expect(store.accessTableMissing).toBe(true)
    expect(store.loadError).toBe('')
    expect(store.loaded).toBe(false)

    adminCall.mockImplementation(async (method: string) => {
      if (method === 'access.list') {
        return { rows: [{ ...userRow }], unconfiguredTables: ['Moment'] }
      }
      if (method === 'system.initSchema') {
        return { created: ['access'], seeded: ['access'] }
      }
      throw new Error(`意外的管理方法：${method}`)
    })
    const second = await store.initSchema()
    expect(second).toBe(true)
    expect(adminCall.mock.calls.some((call) => call[0] === 'system.initSchema')).toBe(true)
    expect(store.accessTableMissing).toBe(false)
    expect(store.rows.map((row) => row.name)).toEqual(['User'])
  })

  it('服务未运行时 load 失败并显示错误', async () => {
    adminCall.mockRejectedValueOnce(new Error('服务未运行'))
    const store = useAccessStore()
    const ok = await store.load()
    expect(ok).toBe(false)
    expect(store.loadError).toBe('服务未运行')
    expect(store.accessTableMissing).toBe(false)
  })

  it('未配置的表添加为公开只读新行，移除新行不进删除列表', async () => {
    adminCall.mockImplementation(async (method: string) => {
      if (method === 'access.list') {
        return { rows: [{ ...userRow }], unconfiguredTables: ['Moment'] }
      }
      return { ok: true }
    })
    const store = useAccessStore()
    await store.load()
    expect(store.pendingUnconfiguredTables).toEqual(['Moment'])
    store.addRow('Moment')
    expect(store.pendingUnconfiguredTables).toEqual([])
    expect(store.dirty).toBe(true)
    const added = store.rows.find((row) => row.name === 'Moment')
    expect(added?.isNew).toBe(true)
    expect(added?.get).toEqual(['UNKNOWN', 'LOGIN', 'CONTACT', 'CIRCLE', 'OWNER', 'ADMIN'])
    expect(added?.post).toEqual([])
    store.removeRow('Moment')
    expect(store.dirty).toBe(false)
    expect(store.removedNames).toEqual([])
    expect(store.pendingUnconfiguredTables).toEqual(['Moment'])
  })

  it('移除已有行进入删除列表并随保存提交', async () => {
    const store = useAccessStore()
    await store.load()
    store.removeRow('User')
    expect(store.removedNames).toEqual(['User'])
    expect(store.dirty).toBe(true)
    const ok = await store.save()
    expect(ok).toBe(true)
    expect(adminCall).toHaveBeenCalledWith('access.save', {
      upsert: [],
      remove: ['User'],
    })
  })

  it('applyPreset 可作用于指定行或全部行', async () => {
    const store = useAccessStore()
    await store.load()
    store.applyPreset('admin-only', ['User'])
    expect(store.rows.find((row) => row.name === 'User')?.get).toEqual(['ADMIN'])
    expect(store.rows.find((row) => row.name === 'Moment')?.get).toEqual(['UNKNOWN', 'LOGIN'])
    store.applyPreset('deny-all')
    for (const row of store.rows) {
      for (const operation of ['get', 'head', 'gets', 'heads', 'post', 'put', 'delete'] as const) {
        expect(row[operation]).toEqual([])
      }
    }
  })

  it('resetDefaults 调用重置接口并重新拉取', async () => {
    const store = useAccessStore()
    await store.load()
    const ok = await store.resetDefaults()
    expect(ok).toBe(true)
    expect(adminCall.mock.calls.some((call) => call[0] === 'access.resetDefaults')).toBe(true)
    const listCalls = adminCall.mock.calls.filter((call) => call[0] === 'access.list')
    expect(listCalls).toHaveLength(2)
    expect(store.dirty).toBe(false)
  })

  it('假删配置可写入与清除', async () => {
    const store = useAccessStore()
    await store.load()
    store.setFakeDelete('User', { deletedKey: 'deleted', deletedValue: 1 })
    expect(store.rows.find((row) => row.name === 'User')?.fakeDelete).toEqual({
      deletedKey: 'deleted',
      deletedValue: 1,
    })
    expect(store.dirty).toBe(true)
    store.setFakeDelete('User', null)
    expect(store.rows.find((row) => row.name === 'User')?.fakeDelete).toBeNull()
    expect(store.dirty).toBe(false)
  })
})
