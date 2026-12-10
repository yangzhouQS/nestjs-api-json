import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { ServerLogEntry, ServerLogLevel } from '@shared/server-contract'
import { LOG_BUFFER_LIMIT, useLogStore } from '@renderer/stores/log-store'

const entry = (index: number, level: ServerLogLevel = 'log', message = `日志 ${index}`): ServerLogEntry => ({
  time: 1700000000000 + index,
  level,
  scope: 'App',
  message,
})

const entryWith = (overrides: Partial<ServerLogEntry>): ServerLogEntry => ({
  time: 0,
  level: 'log',
  scope: 'App',
  message: '消息',
  ...overrides,
})

describe('log store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('默认显示全部级别，级别筛选生效', () => {
    const store = useLogStore()
    store.push(entry(1, 'debug'))
    store.push(entry(2, 'log'))
    store.push(entry(3, 'warn'))
    store.push(entry(4, 'error'))
    expect(store.filtered).toHaveLength(4)
    store.setSelectedLevels(['warn', 'error'])
    expect(store.filtered.map((item) => item.level)).toEqual(['warn', 'error'])
    store.setSelectedLevels([])
    expect(store.filtered).toHaveLength(0)
  })

  it('关键字筛选匹配消息、来源与 SQL，忽略大小写', () => {
    const store = useLogStore()
    store.push(entryWith({ message: '查询用户列表' }))
    store.push(entryWith({ scope: 'UserService', message: '服务就绪' }))
    store.push(entryWith({ message: '执行语句', sql: 'SELECT * FROM User', requestId: 'abc' }))
    store.setKeyword('user')
    expect(store.filtered.map((item) => item.message)).toEqual(['服务就绪', '执行语句'])
    store.setKeyword('SELECT * FROM User')
    expect(store.filtered).toHaveLength(1)
    expect(store.filtered[0].requestId).toBe('abc')
    store.setKeyword('  ')
    expect(store.filtered).toHaveLength(3)
  })

  it('暂停时新日志进入待处理队列，继续后合并', () => {
    const store = useLogStore()
    store.push(entry(1))
    store.setPaused(true)
    store.push(entry(2))
    store.push(entry(3))
    expect(store.entries).toHaveLength(1)
    expect(store.pending).toHaveLength(2)
    expect(store.filtered).toHaveLength(1)
    store.setPaused(false)
    expect(store.pending).toHaveLength(0)
    expect(store.entries.map((item) => item.message)).toEqual(['日志 1', '日志 2', '日志 3'])
  })

  it('继续时合并后的缓冲仍遵守容量上限', () => {
    const store = useLogStore()
    for (let index = 0; index < LOG_BUFFER_LIMIT - 1; index += 1) {
      store.push(entry(index))
    }
    store.setPaused(true)
    store.push(entry(LOG_BUFFER_LIMIT - 1))
    store.push(entry(LOG_BUFFER_LIMIT))
    store.setPaused(false)
    expect(store.entries).toHaveLength(LOG_BUFFER_LIMIT)
    expect(store.entries[0].message).toBe('日志 1')
  })

  it('超过容量上限时丢弃最旧的条目', () => {
    const store = useLogStore()
    for (let index = 0; index < LOG_BUFFER_LIMIT + 10; index += 1) {
      store.push(entry(index))
    }
    expect(store.entries).toHaveLength(LOG_BUFFER_LIMIT)
    expect(store.entries[0].message).toBe('日志 10')
    expect(store.entries[LOG_BUFFER_LIMIT - 1].message).toBe(`日志 ${LOG_BUFFER_LIMIT + 9}`)
  })

  it('清空后缓冲、待处理队列与筛选结果为空', () => {
    const store = useLogStore()
    store.push(entry(1))
    store.setPaused(true)
    store.push(entry(2))
    store.clear()
    expect(store.entries).toHaveLength(0)
    expect(store.pending).toHaveLength(0)
    expect(store.filtered).toHaveLength(0)
  })
})
