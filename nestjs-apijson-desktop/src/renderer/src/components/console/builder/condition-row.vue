<script setup lang="ts">
import { computed } from 'vue'
import { Delete } from '@element-plus/icons-vue'
import { inferValueKind, isCatalogOperatorId } from '@renderer/services/request-model'
import type { OperatorId } from '@renderer/services/request-model'
import { operatorLabel, operatorOptionsFor, RESERVED_FIELD_KEYS } from './condition-utils'
import type { ValueKind } from '@renderer/services/request-model'
import ValueInput from './value-input.vue'

export interface ConditionDraft {
  key: string
  column: string
  operator: OperatorId
  value: unknown
  complete: boolean
}

interface Props {
  draft: ConditionDraft
  columns: { name: string; type: string }[]
  /** put 端点的定位条件：非 id 列不提供等于与为空（设计方案 4.4） */
  locatorMode?: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: 'patch', patch: Partial<ConditionDraft>): void
  (e: 'remove'): void
}>()

const kindOf = (column: string): ValueKind =>
  inferValueKind(props.columns.find((item) => item.name === column)?.type)

const isReserved = (name: string): boolean => RESERVED_FIELD_KEYS.has(name)

const operatorOptions = computed<OperatorId[]>(() => {
  const options = operatorOptionsFor(kindOf(props.draft.column))
  if (props.locatorMode && props.draft.column !== 'id') {
    return options.filter((operator) => operator !== 'eq' && operator !== 'isNull')
  }
  return options
})

const handleColumn = (column: string): void => {
  const patch: Partial<ConditionDraft> = { column }
  if (!operatorOptionsFor(kindOf(column)).includes(props.draft.operator) || (props.locatorMode && column !== 'id' && (props.draft.operator === 'eq' || props.draft.operator === 'isNull'))) {
    patch.operator = 'in'
    patch.value = null
  }
  patch.complete = false
  emit('patch', patch)
}

const handleOperator = (operator: string): void => {
  if (!isCatalogOperatorId(operator)) {
    return
  }
  emit('patch', { operator, complete: false })
}

const handleCommit = (value: unknown, complete: boolean): void => {
  emit('patch', { value, complete })
}
</script>

<template>
  <div class="condition-row" :class="{ 'condition-row-incomplete': !draft.complete }">
    <el-select
      :model-value="draft.column"
      size="small"
      filterable
      class="condition-column"
      placeholder="选择字段"
      @update:model-value="handleColumn"
    >
      <el-option
        v-for="column in columns"
        :key="column.name"
        :value="column.name"
        :label="column.name"
        :disabled="isReserved(column.name)"
      >
        <span>{{ column.name }}</span>
        <span v-if="isReserved(column.name)" class="column-reserved-hint">（服务端保留键）</span>
      </el-option>
    </el-select>
    <el-select :model-value="draft.operator" size="small" class="condition-operator" @update:model-value="handleOperator">
      <el-option v-for="operator in operatorOptions" :key="operator" :value="operator" :label="operatorLabel(operator)" />
    </el-select>
    <ValueInput
      :kind="kindOf(draft.column)"
      :operator="draft.operator"
      :initial="draft.value"
      @commit="handleCommit"
    />
    <span v-if="!draft.complete" class="condition-incomplete-mark">未完成</span>
    <el-button :icon="Delete" size="small" text type="danger" class="condition-remove" @click="emit('remove')" />
  </div>
</template>

<style scoped>
.condition-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.condition-row-incomplete {
  outline: 1px dashed var(--el-color-warning);
  border-radius: 4px;
  padding: 2px 4px;
  margin: 0 -4px 8px;
}

.condition-column {
  width: 140px;
  flex: none;
}

.condition-operator {
  width: 104px;
  flex: none;
}

.condition-incomplete-mark {
  flex: none;
  color: var(--el-color-warning);
  font-size: 12px;
}

.condition-remove {
  flex: none;
}

.column-reserved-hint {
  color: var(--el-text-color-secondary);
  font-size: 12px;
  margin-left: 8px;
}
</style>
