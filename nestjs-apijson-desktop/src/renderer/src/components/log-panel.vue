<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { LOG_LEVEL_LABELS, formatLogTime } from '@shared/log-format'
import type { ServerLogLevel } from '@shared/server-contract'
import type { ServerLogEntry } from '@shared/server-contract'
import { useLogStore } from '@renderer/stores/log-store'

const logStore = useLogStore()
const collapsed = ref(false)
const exporting = ref(false)
const panelError = ref('')
const paramsVisible = ref<Set<ServerLogEntry>>(new Set())
const listRef = ref<HTMLElement | null>(null)

const levelTagType: Record<ServerLogLevel, 'primary' | 'info' | 'warning' | 'danger'> = {
  debug: 'info',
  log: 'primary',
  warn: 'warning',
  error: 'danger',
}

const levelLabel = (level: ServerLogLevel): string =>
  LOG_LEVEL_LABELS.find((item) => item.value === level)?.label ?? level.toUpperCase()

const entries = computed(() => logStore.filtered)

const emptyText = computed(() =>
  logStore.entries.length === 0 ? '暂无日志，服务运行后将在此显示输出' : '没有符合当前筛选条件的日志',
)

const levelSelection = computed<ServerLogLevel[]>({
  get: () => logStore.selectedLevels,
  set: (value: ServerLogLevel[]) => logStore.setSelectedLevels(value),
})

const keywordValue = computed<string>({
  get: () => logStore.keyword,
  set: (value: string) => logStore.setKeyword(value),
})

const scrollToBottom = async (): Promise<void> => {
  await nextTick()
  const element = listRef.value
  if (element) element.scrollTop = element.scrollHeight
}

watch(
  () => entries.value.length,
  () => {
    if (logStore.paused || collapsed.value) return
    void scrollToBottom()
  },
)

watch(collapsed, (value) => {
  if (!value && !logStore.paused) void scrollToBottom()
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

const handleTogglePause = (): void => {
  logStore.setPaused(!logStore.paused)
}

const handleClear = (): void => {
  window.apijson.logs.clear().catch(() => undefined)
  logStore.clear()
  paramsVisible.value = new Set()
}

const handleExport = async (): Promise<void> => {
  if (exporting.value) return
  exporting.value = true
  panelError.value = ''
  try {
    const filePath = await window.apijson.logs.export()
    if (filePath) {
      ElMessage.success(`日志已导出到 ${filePath}`)
    }
  } catch (error) {
    panelError.value = error instanceof Error ? error.message : String(error)
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <section class="log-panel" :class="{ 'is-collapsed': collapsed }">
    <header class="log-panel-header">
      <span class="log-panel-title">日志</span>
      <span class="log-panel-count">{{ entries.length }} 条</span>
      <el-button size="small" text @click="collapsed = !collapsed">
        {{ collapsed ? '展开' : '折叠' }}
      </el-button>
    </header>
    <div v-if="!collapsed" class="log-panel-body">
      <div class="log-toolbar">
        <el-checkbox-group v-model="levelSelection" size="small">
          <el-checkbox
            v-for="option in LOG_LEVEL_LABELS"
            :key="option.value"
            :value="option.value"
            size="small"
          >
            {{ option.label }}
          </el-checkbox>
        </el-checkbox-group>
        <el-input
          v-model="keywordValue"
          size="small"
          class="log-search"
          placeholder="搜索关键字"
          clearable
        />
        <div class="log-actions">
          <el-button size="small" @click="handleTogglePause">
            {{ logStore.paused ? '继续' : '暂停' }}
          </el-button>
          <el-button size="small" @click="handleClear">清空</el-button>
          <el-button size="small" :loading="exporting" @click="handleExport">导出</el-button>
        </div>
      </div>
      <el-alert v-if="panelError" :title="panelError" type="error" show-icon :closable="false" />
      <div v-if="entries.length === 0" class="log-empty">{{ emptyText }}</div>
      <div v-else ref="listRef" class="log-list">
        <div v-for="(entry, index) in entries" :key="index" class="log-entry">
          <div class="log-entry-main">
            <span class="log-time mono-text">{{ formatLogTime(entry.time) }}</span>
            <el-tag size="small" :type="levelTagType[entry.level]">{{ levelLabel(entry.level) }}</el-tag>
            <span class="log-scope">{{ entry.scope }}</span>
            <span class="log-message">
              {{ entry.message }}<span v-if="entry.requestId" class="log-request">#{{ entry.requestId }}</span>
            </span>
            <el-button
              v-if="entry.params && entry.params.length > 0"
              link
              size="small"
              class="log-params-toggle"
              @click="toggleParams(entry)"
            >
              {{ paramsVisible.has(entry) ? '隐藏参数' : '显示参数' }}
            </el-button>
          </div>
          <div v-if="entry.sql" class="log-sql mono-text">{{ entry.sql }}</div>
          <pre v-if="entry.params && entry.params.length > 0 && paramsVisible.has(entry)" class="log-params mono-text">{{ JSON.stringify(entry.params, null, 2) }}</pre>
        </div>
      </div>
      <div v-if="logStore.paused && logStore.pending.length > 0" class="log-paused-hint">
        已暂停，新增 {{ logStore.pending.length }} 条日志未显示
      </div>
    </div>
  </section>
</template>

<style scoped>
.log-panel {
  flex: 0 0 auto;
  border-top: 1px solid var(--app-border);
  background-color: var(--app-panel-bg);
  display: flex;
  flex-direction: column;
  max-height: var(--app-log-panel-height);
}

.log-panel.is-collapsed {
  max-height: none;
}

.log-panel-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px var(--app-spacing);
  border-bottom: 1px solid var(--app-border);
  flex: 0 0 auto;
}

.log-panel.is-collapsed .log-panel-header {
  border-bottom: none;
}

.log-panel-title {
  font-weight: 600;
}

.log-panel-count {
  color: var(--app-text-secondary);
  font-size: 12px;
}

.log-panel-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px var(--app-spacing) 8px;
  min-height: 0;
}

.log-toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  flex: 0 0 auto;
  flex-wrap: wrap;
}

.log-search {
  width: 200px;
}

.log-actions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}

.log-list {
  overflow-y: auto;
  min-height: 60px;
  max-height: calc(var(--app-log-panel-height) - 92px);
  font-size: 12px;
  line-height: 1.6;
}

.log-entry {
  border-bottom: 1px dashed var(--app-border);
  padding: 2px 0;
}

.log-entry-main {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.log-time {
  color: var(--app-text-secondary);
  flex: 0 0 auto;
}

.log-scope {
  color: var(--app-text-secondary);
  flex: 0 0 auto;
}

.log-message {
  word-break: break-all;
}

.log-request {
  color: var(--app-text-secondary);
  margin-left: 8px;
  font-family: Consolas, 'Courier New', monospace;
  font-size: 12px;
}

.log-params-toggle {
  margin-left: auto;
  flex: 0 0 auto;
}

.log-sql {
  margin: 0 0 0 60px;
  color: var(--app-text-secondary);
  word-break: break-all;
  white-space: pre-wrap;
}

.log-params {
  margin: 2px 0 0 60px;
  color: var(--app-text-secondary);
  word-break: break-all;
  white-space: pre-wrap;
}

.log-empty {
  color: var(--app-text-secondary);
  padding: 16px 0;
  text-align: center;
  font-size: 12px;
}

.log-paused-hint {
  color: var(--app-text-secondary);
  font-size: 12px;
}
</style>
