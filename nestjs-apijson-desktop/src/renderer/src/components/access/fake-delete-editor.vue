<script setup lang="ts">
import { computed } from 'vue'

interface FakeDeleteConfig {
  deletedKey: string
  deletedValue: number
}

interface Props {
  fakeDelete: FakeDeleteConfig | null
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), { disabled: false })

const emit = defineEmits<{
  (e: 'update:fakeDelete', value: FakeDeleteConfig | null): void
}>()

const enabled = computed<boolean>(() => props.fakeDelete !== null)

const handleEnabledChange = (value: string | number | boolean): void => {
  if (props.disabled) return
  emit('update:fakeDelete', value ? { deletedKey: 'deleted', deletedValue: 1 } : null)
}

const handleKeyChange = (value: string): void => {
  if (!props.fakeDelete || props.disabled) return
  emit('update:fakeDelete', { deletedKey: value, deletedValue: props.fakeDelete.deletedValue })
}

const handleValueChange = (value: number | undefined): void => {
  if (!props.fakeDelete || props.disabled) return
  emit('update:fakeDelete', { deletedKey: props.fakeDelete.deletedKey, deletedValue: value ?? 0 })
}

const keyModel = computed<string>(() => props.fakeDelete?.deletedKey ?? '')
const valueModel = computed<number>(() => props.fakeDelete?.deletedValue ?? 1)
</script>

<template>
  <div class="fake-delete-editor">
    <el-checkbox :model-value="enabled" :disabled="disabled" @update:model-value="handleEnabledChange">
      启用假删
    </el-checkbox>
    <template v-if="enabled">
      <div class="fake-delete-fields">
        <span class="fake-delete-label">删除标记列名</span>
        <el-input
          :model-value="keyModel"
          size="small"
          class="fake-delete-key"
          placeholder="如 deleted"
          :disabled="disabled"
          @update:model-value="handleKeyChange"
        />
        <span class="fake-delete-label">标记值</span>
        <el-input-number
          :model-value="valueModel"
          size="small"
          :min="0"
          :step="1"
          step-strictly
          controls-position="right"
          class="fake-delete-value"
          :disabled="disabled"
          @update:model-value="handleValueChange"
        />
      </div>
      <div class="fake-delete-hint">启用后 DELETE 请求只更新该标记列，不物理删除数据</div>
    </template>
  </div>
</template>

<style scoped>
.fake-delete-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 4px 12px 8px 56px;
}

.fake-delete-fields {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.fake-delete-label {
  color: var(--app-text-secondary);
  flex: 0 0 auto;
}

.fake-delete-key {
  width: 180px;
}

.fake-delete-value {
  width: 120px;
}

.fake-delete-hint {
  color: var(--app-text-secondary);
  font-size: 12px;
}
</style>
