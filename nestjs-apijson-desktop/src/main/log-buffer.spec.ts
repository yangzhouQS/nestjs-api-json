import { describe, expect, it } from 'vitest'
import { formatLogEntry, LOG_BUFFER_LIMIT, LogBuffer } from './log-buffer'

const entry = (index: number) => ({
  time: 1700000000000 + index,
  level: 'debug' as const,
  scope: 'DatabaseService',
  message: `日志 ${index}`,
})

describe('日志缓冲', () => {
  it('超过容量时丢弃最旧的条目', () => {
    const buffer = new LogBuffer()
    for (let index = 0; index < LOG_BUFFER_LIMIT + 5; index += 1) buffer.push(entry(index))
    expect(buffer.size()).toBe(LOG_BUFFER_LIMIT)
    expect(buffer.all()[0].message).toBe('日志 5')
    expect(buffer.all()[buffer.size() - 1].message).toBe(`日志 ${LOG_BUFFER_LIMIT + 4}`)
  })

  it('新日志推送给订阅者，退订后不再收到', () => {
    const buffer = new LogBuffer()
    const seen: string[] = []
    const unsubscribe = buffer.subscribe((item) => seen.push(item.message))
    buffer.push(entry(1))
    unsubscribe()
    buffer.push(entry(2))
    expect(seen).toEqual(['日志 1'])
    expect(buffer.size()).toBe(2)
  })

  it('清空后不再有历史条目', () => {
    const buffer = new LogBuffer()
    buffer.push(entry(1))
    buffer.clear()
    expect(buffer.all()).toEqual([])
  })

  it('导出文本包含级别、来源、请求标识与 SQL', () => {
    const text = formatLogEntry({
      time: 0,
      level: 'warn',
      scope: 'Verifier',
      message: '权限不足',
      requestId: 'abc',
      sql: 'SELECT 1',
      params: [7],
    })
    expect(text).toContain('WARN  [Verifier] #abc 权限不足 sql=SELECT 1 params=[7]')
    expect(bufferText()).toContain('日志 1')
  })
})

const bufferText = (): string => {
  const buffer = new LogBuffer()
  buffer.push(entry(1))
  return buffer.toText()
}
