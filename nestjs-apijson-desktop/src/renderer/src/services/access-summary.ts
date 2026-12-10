import type { AccessRow, AccessSaveParams } from '@shared/admin-protocol'

export type AccessOperation = 'get' | 'head' | 'gets' | 'heads' | 'post' | 'put' | 'delete'

export const ACCESS_OPERATIONS: AccessOperation[] = ['get', 'head', 'gets', 'heads', 'post', 'put', 'delete']

export const READ_ACCESS_OPERATIONS: AccessOperation[] = ['get', 'head', 'gets', 'heads']

export const WRITE_ACCESS_OPERATIONS: AccessOperation[] = ['post', 'put', 'delete']

export const ACCESS_ROLE_ORDER = ['UNKNOWN', 'LOGIN', 'CONTACT', 'CIRCLE', 'OWNER', 'ADMIN'] as const

export type AccessRole = (typeof ACCESS_ROLE_ORDER)[number]

export interface AccessRoleOption {
  value: AccessRole
  label: string
}

export const ACCESS_ROLE_OPTIONS: AccessRoleOption[] = [
  { value: 'UNKNOWN', label: '游客' },
  { value: 'LOGIN', label: '登录' },
  { value: 'CONTACT', label: '联系人' },
  { value: 'CIRCLE', label: '圈子' },
  { value: 'OWNER', label: '所有者' },
  { value: 'ADMIN', label: '管理员' },
]

const ROLE_ABBREVIATIONS: Record<string, string> = {
  UNKNOWN: 'U',
  LOGIN: 'L',
  CONTACT: 'CT',
  CIRCLE: 'CI',
  OWNER: 'O',
  ADMIN: 'A',
}

const LOGIN_AND_ABOVE: string[] = ['LOGIN', 'CONTACT', 'CIRCLE', 'OWNER', 'ADMIN']

const containsExactly = (roles: string[], expected: string[]): boolean => {
  if (roles.length !== expected.length) return false
  const set = new Set(roles)
  return expected.every((role) => set.has(role))
}

export function summarizeRoles(roles: string[]): string {
  const unique = Array.from(new Set(roles))
  if (unique.length === 0) return '禁止'
  if (containsExactly(unique, [...ACCESS_ROLE_ORDER])) return '全部'
  if (containsExactly(unique, LOGIN_AND_ABOVE)) return '登录+'
  if (containsExactly(unique, ['OWNER', 'ADMIN'])) return 'OA'
  if (containsExactly(unique, ['ADMIN'])) return '仅管理员'
  return unique
    .slice()
    .sort((a, b) => ACCESS_ROLE_ORDER.indexOf(a as AccessRole) - ACCESS_ROLE_ORDER.indexOf(b as AccessRole))
    .map((role) => ROLE_ABBREVIATIONS[role] ?? role)
    .join('')
}

export function normalizeRoles(roles: string[]): string[] {
  return ACCESS_ROLE_ORDER.filter((role) => roles.includes(role))
}

export type AccessPresetId = 'public-read' | 'login-write' | 'admin-only' | 'deny-all'

export interface AccessPresetOption {
  id: AccessPresetId
  label: string
}

export const ACCESS_PRESETS: AccessPresetOption[] = [
  { id: 'public-read', label: '公开只读' },
  { id: 'login-write', label: '登录可读写' },
  { id: 'admin-only', label: '仅管理员' },
  { id: 'deny-all', label: '禁止所有人' },
]

export function presetRoles(preset: AccessPresetId, operation: AccessOperation): string[] {
  switch (preset) {
    case 'public-read':
      return READ_ACCESS_OPERATIONS.includes(operation) ? [...ACCESS_ROLE_ORDER] : []
    case 'login-write':
      return [...LOGIN_AND_ABOVE]
    case 'admin-only':
      return ['ADMIN']
    case 'deny-all':
      return []
  }
}

export function createPresetRow(name: string, preset: AccessPresetId = 'public-read'): AccessRow {
  return {
    name,
    alias: '',
    get: presetRoles(preset, 'get'),
    head: presetRoles(preset, 'head'),
    gets: presetRoles(preset, 'gets'),
    heads: presetRoles(preset, 'heads'),
    post: presetRoles(preset, 'post'),
    put: presetRoles(preset, 'put'),
    delete: presetRoles(preset, 'delete'),
    fakeDelete: null,
  }
}

export const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

export interface AccessValidationResult {
  ok: boolean
  errors: string[]
}

export function validateDraft(rows: AccessRow[]): AccessValidationResult {
  const errors: string[] = []
  const seenNames = new Set<string>()
  const validRoles = ACCESS_ROLE_ORDER as readonly string[]
  for (const row of rows) {
    const name = (row.name ?? '').trim()
    if (!name) {
      errors.push('表名不能为空')
    } else if (!IDENTIFIER_PATTERN.test(name)) {
      errors.push(`表名不合法：${name}`)
    } else if (seenNames.has(name)) {
      errors.push(`表名重复：${name}`)
    } else {
      seenNames.add(name)
    }
    const alias = (row.alias ?? '').trim()
    if (alias && !IDENTIFIER_PATTERN.test(alias)) {
      errors.push(`别名不合法：${alias}`)
    }
    for (const operation of ACCESS_OPERATIONS) {
      for (const role of row[operation] ?? []) {
        if (!validRoles.includes(role)) {
          errors.push(`${name || '(未命名)'} 的 ${operation.toUpperCase()} 角色不合法：${role}`)
        }
      }
    }
  }
  return { ok: errors.length === 0, errors }
}

export interface AccessDraftRow extends AccessRow {
  isNew: boolean
}

export interface AccessDraft {
  rows: AccessDraftRow[]
  originalRows: AccessRow[]
  removedNames: string[]
}

export const rolesEqual = (a: string[], b: string[]): boolean => {
  if (a.length !== b.length) return false
  return a.every((role) => b.includes(role))
}

const fakeDeleteEqual = (a: AccessRow['fakeDelete'], b: AccessRow['fakeDelete']): boolean => {
  if (!a && !b) return true
  if (!a || !b) return false
  return a.deletedKey === b.deletedKey && a.deletedValue === b.deletedValue
}

export function rowsEqual(a: AccessRow, b: AccessRow): boolean {
  return (
    (a.alias ?? '').trim() === (b.alias ?? '').trim() &&
    ACCESS_OPERATIONS.every((operation) => rolesEqual(a[operation] ?? [], b[operation] ?? [])) &&
    fakeDeleteEqual(a.fakeDelete ?? null, b.fakeDelete ?? null)
  )
}

export const cloneAccessRow = (row: AccessRow): AccessRow => ({
  id: row.id,
  name: row.name,
  alias: row.alias ?? '',
  get: [...(row.get ?? [])],
  head: [...(row.head ?? [])],
  gets: [...(row.gets ?? [])],
  heads: [...(row.heads ?? [])],
  post: [...(row.post ?? [])],
  put: [...(row.put ?? [])],
  delete: [...(row.delete ?? [])],
  fakeDelete: row.fakeDelete ? { ...row.fakeDelete } : null,
})

export const toDraftRow = (row: AccessRow): AccessDraftRow => ({ ...cloneAccessRow(row), isNew: false })

export function buildSavePayload(draft: AccessDraft): AccessSaveParams {
  const originalByName = new Map(draft.originalRows.map((row) => [row.name, row]))
  const upsert: AccessRow[] = []
  for (const row of draft.rows) {
    const original = originalByName.get(row.name)
    if (row.isNew || !original || !rowsEqual(row, original)) {
      upsert.push(cloneAccessRow(row))
    }
  }
  return { upsert, remove: [...draft.removedNames] }
}
