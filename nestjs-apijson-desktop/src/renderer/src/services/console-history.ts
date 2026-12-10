export interface ConsoleHistoryItem {
  time: number
  endpoint: string
  role: string
  userId: number
  bodyText: string
  httpStatus: number
  code: number | null
}

export const CONSOLE_HISTORY_STORAGE_KEY = 'apijson-desktop.console-history'
export const CONSOLE_HISTORY_LIMIT = 100

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const resolveStorage = (): StorageLike | null => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
    const storage = (globalThis as { localStorage?: StorageLike }).localStorage
    return storage ?? null
  } catch {
    return null
  }
}

const isHistoryItem = (value: unknown): value is ConsoleHistoryItem => {
  if (value === null || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    typeof item.time === 'number' &&
    typeof item.endpoint === 'string' &&
    typeof item.role === 'string' &&
    typeof item.userId === 'number' &&
    typeof item.bodyText === 'string' &&
    typeof item.httpStatus === 'number' &&
    (item.code === null || typeof item.code === 'number')
  )
}

export function loadConsoleHistory(): ConsoleHistoryItem[] {
  const storage = resolveStorage()
  if (!storage) return []
  try {
    const raw = storage.getItem(CONSOLE_HISTORY_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isHistoryItem)
  } catch {
    return []
  }
}

export function saveConsoleHistory(items: ConsoleHistoryItem[]): ConsoleHistoryItem[] {
  const capped = items.slice(0, CONSOLE_HISTORY_LIMIT)
  const storage = resolveStorage()
  if (storage) {
    try {
      storage.setItem(CONSOLE_HISTORY_STORAGE_KEY, JSON.stringify(capped))
    } catch {
      return capped
    }
  }
  return capped
}
