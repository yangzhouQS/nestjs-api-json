<script setup lang="ts">
/** 分页：每页条数与页码，仅数组形态显示；子表只显示每页条数（设计方案 5.3） */
import { computed, ref, watch } from 'vue'
import { useBuilderStore } from '@renderer/stores/builder-store'

interface Props {
  path: string
  table: string
  /** 子表：只显示每页条数 */
  childOnly?: boolean
  pendingSource?: string
}

const props = defineProps<Props>()

const builderStore = useBuilderStore()

const MAX_PAGING = 100

const countText = ref('')
const pageText = ref('')

const pendingSource = computed(() => props.pendingSource ?? `paging-${props.path}`)

const parseCount = (raw: string): number | null => {
  if (raw.trim() === '') return null
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0 || value > MAX_PAGING) return Number.NaN
  return value
}

const parsePage = (raw: string): number | null => {
  if (raw.trim() === '') return null
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0 || value > MAX_PAGING) return Number.NaN
  return value
}

const countInvalid = computed(() => parseCount(countText.value) !== null && Number.isNaN(parseCount(countText.value)))
const pageInvalid = computed(() => parsePage(pageText.value) !== null && Number.isNaN(parsePage(pageText.value)))

const rebuild = (): void => {
  const node = builderStore.resolveNode([props.path])
  countText.value = node?.paging.count !== undefined ? String(node.paging.count) : ''
  pageText.value = node?.paging.page !== undefined ? String(node.paging.page) : ''
}

watch(
  () => [builderStore.revision, props.path] as const,
  () => rebuild(),
  { immediate: true, deep: true },
)

const commit = (): void => {
  const count = parseCount(countText.value)
  const page = parsePage(pageText.value)
  if (Number.isNaN(count) || Number.isNaN(page)) {
    builderStore.setPending(pendingSource.value, 1)
    return
  }
  const patch: { count?: number; page?: number } = {}
  if (count !== null) patch.count = count
  if (!props.childOnly && page !== null) patch.page = page
  builderStore.setPaging(props.path, patch)
  builderStore.setPending(pendingSource.value, 0)
}

watch([countText, pageText], commit)
</script>

<template>
  <div class="paging-editor">
    <span class="paging-label">每页</span>
    <el-input
      v-model="countText"
      :class="{ 'paging-invalid': countInvalid }"
      class="paging-input"
      size="small"
      placeholder="10"
    />
    <template v-if="!childOnly">
      <span class="paging-label">第</span>
      <el-input
        v-model="pageText"
        :class="{ 'paging-invalid': pageInvalid }"
        class="paging-input"
        size="small"
        placeholder="0"
      />
      <span class="paging-label">页</span>
    </template>
    <span v-if="countInvalid || pageInvalid" class="paging-hint paging-invalid-hint">
      范围 0–100 的整数，超出后发送禁用
    </span>
  </div>
</template>

<style scoped>
.paging-editor {
  display: flex;
  align-items: center;
  gap: 8px;
}

.paging-label {
  font-size: 13px;
  color: var(--el-text-color-regular);
}

.paging-input {
  width: 90px;
}

.paging-invalid :deep(.el-input__wrapper) {
  box-shadow: 0 0 0 1px var(--el-color-danger) inset;
}

.paging-hint {
  font-size: 12px;
}

.paging-invalid-hint {
  color: var(--el-color-danger);
}
</style>
