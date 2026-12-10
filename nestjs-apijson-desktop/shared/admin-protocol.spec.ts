import { describe, expect, it } from 'vitest'
import { ADMIN_METHODS, assertAdminMethod, isAdminMethod } from './admin-protocol'

describe('管理方法白名单', () => {
  it('13 个方法无重复且全部可被识别', () => {
    expect(new Set(ADMIN_METHODS).size).toBe(13)
    for (const method of ADMIN_METHODS) {
      expect(isAdminMethod(method)).toBe(true)
    }
  })

  it('非法方法名不被识别，断言时抛出 UNKNOWN_METHOD', () => {
    expect(isAdminMethod('fs.readFile')).toBe(false)
    expect(isAdminMethod('')).toBe(false)
    expect(isAdminMethod(undefined)).toBe(false)
    expect(isAdminMethod(42)).toBe(false)
    expect(() => assertAdminMethod('nope')).toThrow(
      expect.objectContaining({ code: 'UNKNOWN_METHOD' }),
    )
    expect(assertAdminMethod('access.list')).toBe('access.list')
  })
})
