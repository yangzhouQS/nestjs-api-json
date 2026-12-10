import type { ServerLogEntry } from '@shared/server-contract'
import { formatLogEntry } from '@shared/log-format'

export { formatLogEntry }
export { LOG_LEVEL_ORDER, LOG_LEVEL_LABELS, formatLogTime } from '@shared/log-format'

export const LOG_BUFFER_LIMIT = 2000

export class LogBuffer {
  private entries: ServerLogEntry[] = []
  private readonly listeners = new Set<(entry: ServerLogEntry) => void>()

  push(entry: ServerLogEntry): void {
    this.entries.push(entry)
    if (this.entries.length > LOG_BUFFER_LIMIT) {
      this.entries.splice(0, this.entries.length - LOG_BUFFER_LIMIT)
    }
    for (const listener of [...this.listeners]) listener(entry)
  }

  all(): ServerLogEntry[] {
    return [...this.entries]
  }

  size(): number {
    return this.entries.length
  }

  clear(): void {
    this.entries = []
  }

  subscribe(listener: (entry: ServerLogEntry) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  toText(): string {
    return this.entries.map(formatLogEntry).join('\n')
  }
}
