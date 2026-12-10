<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ConsoleResponseSummary } from '@renderer/stores/console-store'
import JsonTree from '@renderer/components/console/json-tree.vue'

interface Props {
  response: ConsoleResponseSummary | null
  sending: boolean
}

const props = defineProps<Props>()
const activeTab = ref('body')

const codeText = computed(() => {
  const code = props.response?.code
  return code === null || code === undefined ? '—' : String(code)
})

const codeClass = computed(() => (props.response?.code === 200 ? 'summary-ok' : 'summary-bad'))
const httpClass = computed(() => (props.response?.httpStatus === 200 ? 'summary-ok' : 'summary-bad'))

const formattedBody = computed(() => {
  const response = props.response
  if (!response) return ''
  if (response.body !== undefined) return JSON.stringify(response.body, null, 2)
  return response.bodyText
})

interface TableData {
  columns: string[]
  rows: Array<Record<string, unknown>>
}

const tableData = computed<TableData | null>(() => {
  const body = props.response?.body
  if (body === null || body === undefined || typeof body !== 'object' || Array.isArray(body)) {
    return null
  }
  const list = (body as Record<string, unknown>)['[]']
  if (!Array.isArray(list) || list.length === 0) return null
  const columns: string[] = []
  const rows: Array<Record<string, unknown>> = []
  for (const item of list) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const row: Record<string, unknown> = {}
    for (const value of Object.values(item as Record<string, unknown>)) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
      for (const [key, cell] of Object.entries(value as Record<string, unknown>)) {
        if (!Object.prototype.hasOwnProperty.call(row, key)) {
          columns.push(key)
        }
        row[key] = cell
      }
    }
    if (Object.keys(row).length > 0) rows.push(row)
  }
  if (rows.length === 0) return null
  return { columns, rows }
})

const formatCell = (row: Record<string, unknown>, column: { property: string }): string => {
  const value = row[column.property]
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}
</script>

<template>
  <div class="response-viewer">
    <div v-if="!response" class="response-empty">
      {{ sending ? '请求发送中' : '尚未发送请求，编辑请求体后点击发送' }}
    </div>
    <template v-else>
      <div class="response-summary">
        <span class="summary-item">HTTP <span class="summary-value" :class="httpClass">{{ response.httpStatus }}</span></span>
        <span class="summary-item">code <span class="summary-value summary-code" :class="codeClass">{{ codeText }}</span></span>
        <span class="summary-item">耗时 <span class="summary-value">{{ response.elapsedMs }} ms</span></span>
        <span v-if="response.msg" class="summary-msg">{{ response.msg }}</span>
      </div>
      <el-tabs v-model="activeTab" class="response-tabs">
        <el-tab-pane label="响应体" name="body">
          <div class="tabs-body">
            <JsonTree v-if="response.body !== undefined" name="root" :value="response.body" />
            <pre v-else class="raw-body mono-text">{{ response.bodyText }}</pre>
          </div>
        </el-tab-pane>
        <el-tab-pane label="原始" name="raw">
          <pre class="raw-body mono-text">{{ formattedBody }}</pre>
        </el-tab-pane>
        <el-tab-pane label="表格" name="table" :disabled="!tableData">
          <div v-if="tableData" class="tabs-body">
            <el-table :data="tableData.rows" size="small" border>
              <el-table-column
                v-for="column in tableData.columns"
                :key="column"
                :prop="column"
                :label="column"
                :formatter="formatCell"
              />
            </el-table>
          </div>
        </el-tab-pane>
      </el-tabs>
    </template>
  </div>
</template>

<style scoped>
.response-viewer {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.response-empty {
  color: var(--app-text-secondary);
  padding: 24px 0;
  text-align: center;
}

.response-summary {
  display: flex;
  align-items: baseline;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}

.summary-item {
  color: var(--app-text-secondary);
}

.summary-value {
  font-weight: 600;
  color: var(--app-text);
}

.summary-ok {
  color: var(--el-color-success);
}

.summary-bad {
  color: var(--el-color-danger);
}

.summary-msg {
  color: var(--app-text-secondary);
  word-break: break-all;
  flex: 1 1 160px;
  min-width: 0;
}

.tabs-body {
  max-height: 340px;
  overflow: auto;
}

.raw-body {
  margin: 0;
  max-height: 340px;
  overflow: auto;
  font-size: 13px;
  line-height: 1.6;
  word-break: break-all;
  white-space: pre-wrap;
}
</style>
