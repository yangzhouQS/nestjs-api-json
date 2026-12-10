import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { ServerLogEntry, ServerLogLevel } from '@shared/server-contract'

export const LOG_BUFFER_LIMIT = 2000
export const ALL_LOG_LEVELS: ServerLogLevel[] = ['debug', 'log', 'warn', 'error']

const appendCapped = (list: ServerLogEntry[], incoming: ServerLogEntry[]): ServerLogEntry[] => {
  const merged = [...list, ...incoming]
  return merged.length > LOG_BUFFER_LIMIT ? merged.slice(merged.length - LOG_BUFFER_LIMIT) : merged
}

const entryMatchesKeyword = (entry: ServerLogEntry, keyword: string): boolean => {
  if (!keyword) return true
  const haystack = [entry.message, entry.scope, entry.sql ?? '', entry.requestId ?? '']
    .join(' ')
    .toLowerCase()
  return haystack.includes(keyword)
}

export const useLogStore = defineStore('logStore', () => {
  const entries = ref<ServerLogEntry[]>([])
  const pending = ref<ServerLogEntry[]>([])
  const paused = ref(false)
  const selectedLevels = ref<ServerLogLevel[]>([...ALL_LOG_LEVELS])
  const keyword = ref('')
  let activeBinding: Promise<() => void> | null = null

  const filtered = computed(() => {
    const levels = selectedLevels.value
    const search = keyword.value.trim().toLowerCase()
    return entries.value.filter((entry) => levels.includes(entry.level) && entryMatchesKeyword(entry, search))
  })

  const push = (entry: ServerLogEntry): void => {
    if (paused.value) {
      pending.value = appendCapped(pending.value, [entry])
    } else {
      entries.value = appendCapped(entries.value, [entry])
    }
  }

  const setPaused = (value: boolean): void => {
    if (paused.value === value) return
    paused.value = value
    if (!value && pending.value.length > 0) {
      entries.value = appendCapped(entries.value, pending.value)
      pending.value = []
    }
  }

  const clear = (): void => {
    entries.value = []
    pending.value = []
  }

  const setSelectedLevels = (levels: ServerLogLevel[]): void => {
    selectedLevels.value = [...levels]
  }

  const setKeyword = (value: string): void => {
    keyword.value = value
  }

  const bind = (): Promise<() => void> => {
    if (activeBinding) return activeBinding
    activeBinding = (async () => {
      const cancelSubscription = window.apijson.logs.onEntry((entry: ServerLogEntry) => {
        push(entry)
      })
      return () => {
        cancelSubscription()
        activeBinding = null
      }
    })()
    return activeBinding
  }

  return {
    entries,
    pending,
    paused,
    selectedLevels,
    keyword,
    filtered,
    push,
    setPaused,
    clear,
    setSelectedLevels,
    setKeyword,
    bind,
  }
})
