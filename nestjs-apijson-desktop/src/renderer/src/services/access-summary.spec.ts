import { describe, expect, it } from 'vitest'
import type { AccessRow } from '@shared/admin-protocol'
import {
  ACCESS_OPERATIONS,
  buildSavePayload,
  createPresetRow,
  presetRoles,
  summarizeRoles,
  validateDraft,
  type AccessDraftRow,
} from '@renderer/services/access-summary'

const ALL_ROLES = ['UNKNOWN', 'LOGIN', 'CONTACT', 'CIRCLE', 'OWNER', 'ADMIN']
const LOGIN_AND_ABOVE = ['LOGIN', 'CONTACT', 'CIRCLE', 'OWNER', 'ADMIN']

const makeRow = (name: string, overrides: Partial<AccessRow> = {}): AccessRow => ({
  id: 1,
  name,
  alias: '',
  get: [],
  head: [],
  gets: [],
  heads: [],
  post: [],
  put: [],
  delete: [],
  fakeDelete: null,
  ...overrides,
})

describe('summarizeRoles', () => {
  it('空数组显示禁止', () => {
    expect(summarizeRoles([])).toBe('禁止')
  })

  it('恰好六个角色显示全部，与顺序无关', () => {
    expect(summarizeRoles(ALL_ROLES)).toBe('全部')
    expect(summarizeRoles([...ALL_ROLES].reverse())).toBe('全部')
  })

  it('恰好 LOGIN 及以上五个角色显示登录+', () => {
    expect(summarizeRoles(LOGIN_AND_ABOVE)).toBe('登录+')
    expect(summarizeRoles(['ADMIN', 'LOGIN', 'OWNER', 'CIRCLE', 'CONTACT'])).toBe('登录+')
  })

  it('恰好 OWNER 与 ADMIN 显示 OA', () => {
    expect(summarizeRoles(['OWNER', 'ADMIN'])).toBe('OA')
    expect(summarizeRoles(['ADMIN', 'OWNER'])).toBe('OA')
  })

  it('恰好只有 ADMIN 显示仅管理员', () => {
    expect(summarizeRoles(['ADMIN'])).toBe('仅管理员')
  })

  it('其余情况显示按权限等级排序的角色缩写', () => {
    expect(summarizeRoles(['UNKNOWN'])).toBe('U')
    expect(summarizeRoles(['OWNER'])).toBe('O')
    expect(summarizeRoles(['ADMIN', 'LOGIN'])).toBe('LA')
    expect(summarizeRoles(['CIRCLE', 'CONTACT'])).toBe('CTCI')
    expect(summarizeRoles(['ADMIN', 'UNKNOWN', 'LOGIN', 'OWNER'])).toBe('ULOA')
  })

  it('重复角色先去重再判定', () => {
    expect(summarizeRoles(['ADMIN', 'ADMIN'])).toBe('仅管理员')
    expect(summarizeRoles([...ALL_ROLES, 'ADMIN'])).toBe('全部')
  })
})

describe('快速填充预设', () => {
  it('公开只读：读操作全部角色，写操作为空', () => {
    for (const operation of ACCESS_OPERATIONS) {
      const roles = presetRoles('public-read', operation)
      if (['get', 'head', 'gets', 'heads'].includes(operation)) {
        expect(roles).toEqual(ALL_ROLES)
      } else {
        expect(roles).toEqual([])
      }
    }
  })

  it('登录可读写：七个操作都是登录及以上', () => {
    for (const operation of ACCESS_OPERATIONS) {
      expect(presetRoles('login-write', operation)).toEqual(LOGIN_AND_ABOVE)
    }
  })

  it('仅管理员：七个操作都只有 ADMIN', () => {
    for (const operation of ACCESS_OPERATIONS) {
      expect(presetRoles('admin-only', operation)).toEqual(['ADMIN'])
    }
  })

  it('禁止所有人：七个操作都为空', () => {
    for (const operation of ACCESS_OPERATIONS) {
      expect(presetRoles('deny-all', operation)).toEqual([])
    }
  })

  it('createPresetRow 默认生成公开只读内容的新行', () => {
    const row = createPresetRow('NewTable')
    expect(row.name).toBe('NewTable')
    expect(row.alias).toBe('')
    expect(row.get).toEqual(ALL_ROLES)
    expect(row.head).toEqual(ALL_ROLES)
    expect(row.gets).toEqual(ALL_ROLES)
    expect(row.heads).toEqual(ALL_ROLES)
    expect(row.post).toEqual([])
    expect(row.put).toEqual([])
    expect(row.delete).toEqual([])
    expect(row.fakeDelete).toBeNull()
    expect(row.id).toBeUndefined()
  })
})

describe('validateDraft', () => {
  it('合法草稿通过校验', () => {
    const result = validateDraft([
      makeRow('User', { alias: 'user_alias', get: ALL_ROLES }),
      makeRow('Moment', {
        post: LOGIN_AND_ABOVE,
        fakeDelete: { deletedKey: 'deleted', deletedValue: 1 },
      }),
    ])
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual([])
  })

  it('表名为空不通过', () => {
    const result = validateDraft([makeRow('')])
    expect(result.ok).toBe(false)
    expect(result.errors).toContain('表名不能为空')
  })

  it('表名不匹配标识符规则不通过', () => {
    const result = validateDraft([makeRow('9bad'), makeRow('bad-name')])
    expect(result.ok).toBe(false)
    expect(result.errors.filter((item) => item.includes('表名不合法'))).toHaveLength(2)
  })

  it('表名重复不通过', () => {
    const result = validateDraft([makeRow('User'), makeRow('User')])
    expect(result.ok).toBe(false)
    expect(result.errors).toContain('表名重复：User')
  })

  it('别名非法不通过，合法或空别名通过', () => {
    expect(validateDraft([makeRow('User', { alias: 'bad!' })]).ok).toBe(false)
    expect(validateDraft([makeRow('User', { alias: 'bad!' })]).errors[0]).toContain('别名不合法')
    expect(validateDraft([makeRow('User', { alias: 'user_alias' })]).ok).toBe(true)
    expect(validateDraft([makeRow('User', { alias: '' })]).ok).toBe(true)
  })

  it('角色不在六个合法值内不通过', () => {
    const result = validateDraft([makeRow('User', { get: ['SUPER'] })])
    expect(result.ok).toBe(false)
    expect(result.errors[0]).toContain('GET 角色不合法：SUPER')
  })
})

describe('buildSavePayload', () => {
  it('区分新增、修改与删除', () => {
    const draftRows: AccessDraftRow[] = [
      { ...makeRow('User', { id: 1, get: ALL_ROLES }), isNew: false },
      { ...makeRow('Moment', { id: 2, gets: ['UNKNOWN'] }), isNew: false },
      { ...makeRow('NewTable'), id: undefined, isNew: true },
      { ...makeRow('Privacy', { id: 3 }), isNew: false },
    ]
    const payload = buildSavePayload({
      rows: draftRows,
      originalRows: [
        makeRow('User', { id: 1, get: ALL_ROLES }),
        makeRow('Moment', { id: 2 }),
        makeRow('Privacy', { id: 3 }),
      ],
      removedNames: ['Privacy'],
    })
    expect(payload.remove).toEqual(['Privacy'])
    expect(payload.upsert.map((row) => row.name)).toEqual(['Moment', 'NewTable'])
    const moment = payload.upsert.find((row) => row.name === 'Moment')
    expect(moment?.id).toBe(2)
    expect(moment?.gets).toEqual(['UNKNOWN'])
    const added = payload.upsert.find((row) => row.name === 'NewTable')
    expect(added?.id).toBeUndefined()
    expect(added?.get).toEqual([])
  })

  it('角色集合相同但顺序不同不算修改', () => {
    const original = makeRow('User', { id: 1, get: ['LOGIN', 'OWNER'] })
    const payload = buildSavePayload({
      rows: [{ ...makeRow('User', { id: 1, get: ['OWNER', 'LOGIN'] }), isNew: false }],
      originalRows: [original],
      removedNames: [],
    })
    expect(payload.upsert).toEqual([])
  })

  it('没有任何修改时载荷为空', () => {
    const original = makeRow('User', { id: 1 })
    const payload = buildSavePayload({
      rows: [{ ...makeRow('User', { id: 1 }), isNew: false }],
      originalRows: [original],
      removedNames: [],
    })
    expect(payload.upsert).toEqual([])
    expect(payload.remove).toEqual([])
  })
})
