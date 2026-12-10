<script setup lang="ts">
import { ElMessageBox } from 'element-plus'
import { formatLogTime } from '@shared/log-format'
import { formatConsoleIdentity, type ConsoleHistoryItem } from '@renderer/stores/console-store'

interface Props {
  history: ConsoleHistoryItem[]
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'restore', item: ConsoleHistoryItem): void
  (e: 'clear'): void
}>()

const codeText = (item: ConsoleHistoryItem): string =>
  item.code === null ? '—' : String(item.code)

const codeClass = (item: ConsoleHistoryItem): string =>
  item.code === 200 ? 'history-ok' : 'history-bad'

const handleClear = async (): Promise<void> => {
  try {
    await ElMessageBox.confirm('确定清空全部调试历史？', '清空历史', {
      type: 'warning',
      confirmButtonText: '清空',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  emit('clear')
}
</script>

<template>
  <div class="history-list">
    <div class="history-toolbar">
      <span class="history-count">{{ history.length }} 条记录</span>
      <el-button size="small" :disabled="history.length === 0" @click="handleClear">清空历史</el-button>
    </div>
    <div v-if="history.length === 0" class="history-empty">暂无历史记录，发送请求后将在此显示</div>
    <ul v-else class="history-items">
      <li
        v-for="item in history"
        :key="`${item.time}-${item.endpoint}-${item.role}-${item.userId}`"
        class="history-item"
        @click="emit('restore', item)"
      >
        <span class="history-time mono-text">{{ formatLogTime(item.time) }}</span>
        <span class="history-endpoint mono-text">/{{ item.endpoint }}</span>
        <span class="history-identity">{{ formatConsoleIdentity(item) }}</span>
        <span class="history-http">HTTP {{ item.httpStatus }}</span>
        <span class="history-code" :class="codeClass(item)">code {{ codeText(item) }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.history-list {
  min-width: 0;
}

.history-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.history-count {
  color: var(--app-text-secondary);
  font-size: 12px;
}

.history-empty {
  color: var(--app-text-secondary);
  font-size: 12px;
  padding: 8px 0;
}

.history-items {
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 200px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.history-item {
  display: flex;
  align-items: baseline;
  gap: 16px;
  padding: 3px 8px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
}

.history-item:hover {
  background-color: var(--el-fill-color-light);
}

.history-time {
  color: var(--app-text-secondary);
  flex: 0 0 auto;
}

.history-endpoint {
  flex: 0 0 auto;
}

.history-identity {
  flex: 0 0 auto;
  color: var(--app-text-secondary);
}

.history-http {
  flex: 0 0 auto;
  color: var(--app-text-secondary);
}

.history-code {
  flex: 0 0 auto;
}

.history-ok {
  color: var(--el-color-success);
}

.history-bad {
  color: var(--el-color-danger);
}
</style>
