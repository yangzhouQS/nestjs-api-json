<script setup lang="ts">
/** 排序列表：行的先后就是排序的优先级（设计方案 5.3）；计数端点下不显示（由面板控制） */
import { computed, ref, watch } from 'vue'
import { Delete, Plus, Top } from '@element-plus/icons-vue'
import { useBuilderStore } from '@renderer/stores/builder-store'
import { useSchemaStore } from '@renderer/stores/schema-store'
import { RESERVED_FIELD_KEYS } from './condition-utils'

interface Props {
  path: string[]
  table: string
  pendingSource?: string
}

const props = defineProps<Props>()

const builderStore = useBuilderStore()
const schemaStore = useSchemaStore()

interface OrderDraft {
  key: string
  expression: string
  direction: 'asc' | 'desc'
  complete: boolean
}

const drafts = ref<OrderDraft[]>([])
let orderSeq = 0

const pendingSource = computed(() => props.pendingSource ?? `orders-${props.path.join('/')}`)
const columns = computed(() => schemaStore.schemas[props.table]?.columns ?? [])

const rebuild = (): void => {
  const node = builderStore.resolveNode(props.path)
  drafts.value = (node?.order ?? []).map((item) => ({
    key: `order-${(orderSeq += 1)}`,
    expression: item.expression,
    direction: item.direction,
    complete: true,
  }))
}

watch(
  () => [builderStore.revision, props.path] as const,
  () => rebuild(),
  { immediate: true, deep: true },
)

const syncToModel = (): void => {
  const complete = drafts.value.filter((item) => item.complete)
  builderStore.replaceOrders(
    props.path,
    complete.map((item) => ({ expression: item.expression, direction: item.direction })),
  )
  builderStore.setPending(pendingSource.value, drafts.value.length - complete.length)
}

const handleColumn = (key: string, expression: string): void => {
  const draft = drafts.value.find((item) => item.key === key)
  if (!draft) return
  draft.expression = expression
  draft.complete = expression !== '' && !RESERVED_FIELD_KEYS.has(expression)
  syncToModel()
}

const handleDirection = (key: string, direction: 'asc' | 'desc'): void => {
  const draft = drafts.value.find((item) => item.key === key)
  if (!draft) return
  draft.direction = direction
  syncToModel()
}

const handleRemove = (key: string): void => {
  drafts.value = drafts.value.filter((item) => item.key !== key)
  syncToModel()
}

const moveUp = (index: number): void => {
  if (index <= 0) return
  const [item] = drafts.value.splice(index, 1)
  drafts.value.splice(index - 1, 0, item)
  syncToModel()
}

const addOrder = (): void => {
  drafts.value.push({ key: `order-new-${Date.now()}-${(orderSeq += 1)}`, expression: '', direction: 'asc', complete: false })
  syncToModel()
}
</script>

<template>
  <div class="order-editor">
    <div v-for="(draft, index) in drafts" :key="draft.key" class="order-row" :class="{ 'order-row-incomplete': !draft.complete }">
      <el-select
        :model-value="draft.expression"
        size="small"
        filterable
        class="order-column"
        placeholder="选择字段"
        @update:model-value="(value: string) => handleColumn(draft.key, value)"
      >
        <el-option
          v-for="column in columns"
          :key="column.name"
          :value="column.name"
          :label="column.name"
          :disabled="RESERVED_FIELD_KEYS.has(column.name)"
        >
          <span>{{ column.name }}</span>
          <span v-if="RESERVED_FIELD_KEYS.has(column.name)" class="order-reserved-hint">（服务端保留键）</span>
        </el-option>
      </el-select>
      <el-radio-group
        :model-value="draft.direction"
        size="small"
        @update:model-value="(value: unknown) => handleDirection(draft.key, value as 'asc' | 'desc')"
      >
        <el-radio-button value="asc">升序</el-radio-button>
        <el-radio-button value="desc">降序</el-radio-button>
      </el-radio-group>
      <el-button v-if="index > 0" :icon="Top" size="small" text @click="moveUp(index)" />
      <el-button :icon="Delete" size="small" text type="danger" @click="handleRemove(draft.key)" />
    </div>
    <el-button :icon="Plus" size="small" @click="addOrder">添加排序</el-button>
    <span v-if="drafts.some((item) => !item.complete)" class="order-incomplete-hint">有未完成的排序行，发送已禁用</span>
  </div>
</template>

<style scoped>
.order-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.order-row-incomplete {
  outline: 1px dashed var(--el-color-warning);
  border-radius: 4px;
  padding: 2px 4px;
  margin: 0 -4px 8px;
}

.order-column {
  width: 160px;
  flex: none;
}

.order-reserved-hint {
  color: var(--el-text-color-secondary);
  font-size: 12px;
  margin-left: 8px;
}

.order-incomplete-hint {
  margin-left: 12px;
  color: var(--el-color-warning);
  font-size: 12px;
}
</style>

