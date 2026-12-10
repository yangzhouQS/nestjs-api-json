<script setup lang="ts">
import { computed, ref } from 'vue'
import { useLogStore } from '@renderer/stores/log-store'
import type { ServerLogEntry } from '@shared/server-contract'

interface Props {
  requestId: string
}

const props = defineProps<Props>()
const logStore = useLogStore()
const paramsVisible = ref<Set<ServerLogEntry>>(new Set())

const sqlEntries = computed(() => {
  if (!props.requestId) return []
  return logStore.entries.filter(
    (entry) => entry.requestId === props.requestId && Boolean(entry.sql),
  )
})

const toggleParams = (entry: ServerLogEntry): void => {
  const next = new Set(paramsVisible.value)
  if (next.has(entry)) {
    next.delete(entry)
  } else {
    next.add(entry)
  }
  paramsVisible.value = next
}
</script>

<template>
  <section class="sql-list">
    <h3 class="sql-title">本次请求执行的 SQL（{{ sqlEntries.length }} 条）</h3>
    <div v-if="sqlEntries.length === 0" class="sql-empty">暂无 SQL 日志</div>
    <ol v-else class="sql-items">
      <li v-for="(entry, index) in sqlEntries" :key="index" class="sql-item">
        <div class="sql-line">
          <span class="sql-index">{{ index + 1 }}</span>
          <span class="sql-text mono-text">{{ entry.sql }}</span>
          <el-button
            v-if="entry.params && entry.params.length > 0"
            link
            size="small"
            class="sql-params-toggle"
            @click="toggleParams(entry)"
          >
            {{ paramsVisible.has(entry) ? '隐藏参数' : '显示参数' }}
          </el-button>
        </div>
        <pre
          v-if="entry.params && entry.params.length > 0 && paramsVisible.has(entry)"
          class="sql-params mono-text"
        >{{ JSON.stringify(entry.params, null, 2) }}</pre>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.sql-list {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--app-border);
  min-width: 0;
}

.sql-title {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
}

.sql-empty {
  color: var(--app-text-secondary);
  font-size: 12px;
  padding: 8px 0;
}

.sql-items {
  margin: 0;
  padding-left: 20px;
  max-height: 180px;
  overflow-y: auto;
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sql-item {
  min-width: 0;
}

.sql-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.sql-index {
  color: var(--app-text-secondary);
  flex: 0 0 auto;
}

.sql-text {
  word-break: break-all;
  white-space: pre-wrap;
  color: var(--app-text);
}

.sql-params-toggle {
  margin-left: auto;
  flex: 0 0 auto;
}

.sql-params {
  margin: 2px 0 0 16px;
  color: var(--app-text-secondary);
  word-break: break-all;
  white-space: pre-wrap;
}
</style>
