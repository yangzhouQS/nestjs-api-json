<script setup lang="ts">
import { computed } from 'vue'
import { ElMessage } from 'element-plus'
import { DATA_PAGE_SIZES } from '@renderer/stores/data-store'

interface Props {
  rows: Record<string, unknown>[]
  columns: string[]
  total: number
  page: number
  pageSize: number
  loading?: boolean
  error?: string
}

const props = withDefaults(defineProps<Props>(), { loading: false, error: '' })

const emit = defineEmits<{
  (e: 'update:page', value: number): void
  (e: 'update:pageSize', value: number): void
}>()

const formatCellValue = (value: unknown): string => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

const copyText = async (text: string): Promise<boolean> => {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  }
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  const copied = document.execCommand('copy')
  area.remove()
  return copied
}

const handleCopy = async (text: string): Promise<void> => {
  if (!text) {
    ElMessage.info('单元格没有内容')
    return
  }
  const copied = await copyText(text)
  if (copied) {
    ElMessage.success('已复制单元格内容')
  } else {
    ElMessage.error('复制失败')
  }
}

const handlePageChange = (value: number): void => {
  emit('update:page', value)
}

const handlePageSizeChange = (value: number): void => {
  emit('update:pageSize', value)
}
</script>

<template>
  <div class="data-grid">
    <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" />
    <el-table v-loading="loading" :data="rows" size="small" border class="grid-table">
      <el-table-column v-for="column in columns" :key="column" :label="column" min-width="170">
        <template #default="{ row }">
          <div class="grid-cell">
            <span class="grid-cell-text mono-text">{{ formatCellValue(row[column]) }}</span>
            <el-button link size="small" class="grid-cell-copy" @click="handleCopy(formatCellValue(row[column]))">
              复制
            </el-button>
          </div>
        </template>
      </el-table-column>
      <template #empty>
        <div class="grid-empty">{{ loading ? '数据加载中' : '该表没有数据' }}</div>
      </template>
    </el-table>
    <div class="grid-pagination">
      <el-pagination
        :current-page="props.page"
        :page-size="props.pageSize"
        :page-sizes="DATA_PAGE_SIZES"
        :total="props.total"
        layout="total, sizes, prev, pager, next, jumper"
        size="small"
        background
        @update:current-page="handlePageChange"
        @update:page-size="handlePageSizeChange"
      />
    </div>
  </div>
</template>

<style scoped>
.data-grid {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.grid-table {
  width: 100%;
}

.grid-cell {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-height: 24px;
}

.grid-cell-text {
  word-break: break-all;
  white-space: pre-wrap;
  flex: 1 1 auto;
}

.grid-cell-copy {
  flex: 0 0 auto;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.grid-cell:hover .grid-cell-copy {
  opacity: 1;
}

.grid-empty {
  color: var(--app-text-secondary);
  padding: 16px 0;
}

.grid-pagination {
  display: flex;
  justify-content: flex-end;
}
</style>
