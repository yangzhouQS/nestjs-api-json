import type { ServerLogEntry } from './server-contract'

export const LOG_LEVEL_ORDER: Record<ServerLogEntry['level'], number> = {
  debug: 10,
  log: 20,
  warn: 30,
  error: 40,
}

export const LOG_LEVEL_LABELS: Array<{ value: ServerLogEntry['level']; label: string }> = [
  { value: 'debug', label: 'DEBUG' },
  { value: 'log', label: 'LOG' },
  { value: 'warn', label: 'WARN' },
  { value: 'error', label: 'ERROR' },
]

export function formatLogTime(time: number): string {
  const date = new Date(time)
  const pad = (value: number, width = 2): string => String(value).padStart(width, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

export function formatLogEntry(entry: ServerLogEntry): string {
  const time = new Date(entry.time).toISOString()
  const level = entry.level.toUpperCase().padEnd(5)
  const request = entry.requestId ? ` #${entry.requestId}` : ''
  const sql = entry.sql ? ` sql=${entry.sql}` : ''
  const params = entry.params && entry.params.length > 0 ? ` params=${JSON.stringify(entry.params)}` : ''
  return `${time} ${level} [${entry.scope}]${request} ${entry.message}${sql}${params}`
}
