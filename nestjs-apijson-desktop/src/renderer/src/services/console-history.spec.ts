import { beforeEach, describe, expect, it } from 'vitest'
import {
  CONSOLE_HISTORY_LIMIT,
  CONSOLE_HISTORY_STORAGE_KEY,
  loadConsoleHistory,
  saveConsoleHistory,
  type ConsoleHistoryItem,
} from '@renderer/services/console-history'

const storage = new Map<string, string>()

const storageStub = {
  getItem: (key: string): string | null => storage.get(key) ?? null,
  setItem: (key: string, value: string): void => {
    storage.set(key, value)
  },
}

;(globalThis as { localStorage?: unknown }).localStorage = storageStub

const makeItem = (index: number): ConsoleHistoryItem => ({
  time: 1700000000000 + index,
  endpoint: 'get',
  role: 'GUEST',
  userId: 1,
  bodyText: '{"User":{"id":1}}',
  httpStatus: 200,
  code: 200,
})

beforeEach(() => {
  storage.clear()
  ;(globalThis as { localStorage?: unknown }).localStorage = storageStub
})

describe('console history', () => {
  it('保存后能读回相同条目', () => {
    const saved = saveConsoleHistory([makeItem(1), makeItem(2)])
    expect(saved).toHaveLength(2)
    expect(storage.has(CONSOLE_HISTORY_STORAGE_KEY)).toBe(true)
    const loaded = loadConsoleHistory()
    expect(loaded).toHaveLength(2)
    expect(loaded[0]).toEqual(makeItem(1))
    expect(loaded[1]).toEqual(makeItem(2))
  })

  it('超过 100 条时截断到上限', () => {
    const items = Array.from({ length: 130 }, (_, index) => makeItem(index))
    const saved = saveConsoleHistory(items)
    expect(saved).toHaveLength(CONSOLE_HISTORY_LIMIT)
    const loaded = loadConsoleHistory()
    expect(loaded).toHaveLength(CONSOLE_HISTORY_LIMIT)
    expect(loaded[0].time).toBe(1700000000000)
    expect(loaded[CONSOLE_HISTORY_LIMIT - 1].time).toBe(1700000000000 + CONSOLE_HISTORY_LIMIT - 1)
  })

  it('读取损坏 JSON 时返回空数组', () => {
    storage.set(CONSOLE_HISTORY_STORAGE_KEY, '{bad json')
    expect(loadConsoleHistory()).toEqual([])
  })

  it('数据不是数组时返回空数组', () => {
    storage.set(CONSOLE_HISTORY_STORAGE_KEY, JSON.stringify({ nope: 1 }))
    expect(loadConsoleHistory()).toEqual([])
  })

  it('条目结构不对时被过滤', () => {
    storage.set(
      CONSOLE_HISTORY_STORAGE_KEY,
      JSON.stringify([makeItem(0), { junk: true }, null, 'text']),
    )
    const loaded = loadConsoleHistory()
    expect(loaded).toHaveLength(1)
    expect(loaded[0]).toEqual(makeItem(0))
  })

  it('键不存在或存储不可用时返回空数组', () => {
    expect(loadConsoleHistory()).toEqual([])
    ;(globalThis as { localStorage?: unknown }).localStorage = undefined
    try {
      expect(loadConsoleHistory()).toEqual([])
      const saved = saveConsoleHistory([makeItem(1)])
      expect(saved).toHaveLength(1)
    } finally {
      ;(globalThis as { localStorage?: unknown }).localStorage = storageStub
    }
  })

  it('写入失败时不抛错并返回截断结果', () => {
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (): string | null => null,
      setItem: (): void => {
        throw new Error('quota exceeded')
      },
    }
    try {
      const saved = saveConsoleHistory([makeItem(1), makeItem(2)])
      expect(saved).toHaveLength(2)
    } finally {
      ;(globalThis as { localStorage?: unknown }).localStorage = storageStub
    }
  })
})
