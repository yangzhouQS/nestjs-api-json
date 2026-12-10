<script setup lang="ts">
import { computed, ref } from 'vue'
import { ACCESS_ROLE_OPTIONS, summarizeRoles } from '@renderer/services/access-summary'

interface Props {
  roles: string[]
  changed?: boolean
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), { changed: false, disabled: false })

const emit = defineEmits<{
  (e: 'update:roles', value: string[]): void
}>()

const popoverVisible = ref(false)

const summary = computed(() => summarizeRoles(props.roles))
const isForbidden = computed(() => props.roles.length === 0)

const handleRolesChange = (value: Array<string | number>): void => {
  emit('update:roles', value.map((item) => String(item)))
}

const handleSelectAll = (): void => {
  emit('update:roles', ACCESS_ROLE_OPTIONS.map((option) => option.value))
}

const handleClear = (): void => {
  emit('update:roles', [])
}
</script>

<template>
  <el-popover
    v-model:visible="popoverVisible"
    trigger="click"
    placement="bottom"
    :width="252"
    :disabled="disabled"
    popper-class="role-cell-popover"
  >
    <template #reference>
      <span class="role-cell" :class="{ 'is-forbidden': isForbidden }">
        {{ summary }}<span v-if="changed" class="role-cell-mark">△</span>
      </span>
    </template>
    <div class="role-panel">
      <div class="role-panel-actions">
        <el-button size="small" text @click="handleSelectAll">全选</el-button>
        <el-button size="small" text @click="handleClear">清空</el-button>
      </div>
      <el-checkbox-group :model-value="props.roles" @update:model-value="handleRolesChange">
        <el-checkbox v-for="option in ACCESS_ROLE_OPTIONS" :key="option.value" :value="option.value">
          {{ option.label }}
        </el-checkbox>
      </el-checkbox-group>
      <div class="role-panel-hint">CONTACT 与 CIRCLE 的行级校验服务端尚未实现，这里保存的是完整数据</div>
    </div>
  </el-popover>
</template>

<style scoped>
.role-cell {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 8px;
  border-radius: 4px;
  cursor: pointer;
  min-width: 52px;
  justify-content: center;
  line-height: 20px;
}

.role-cell:hover {
  background-color: var(--el-fill-color-light);
}

.role-cell.is-forbidden {
  color: var(--el-color-danger);
}

.role-cell-mark {
  color: var(--el-color-warning);
  font-size: 12px;
}

.role-panel-actions {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}

.role-panel :deep(.el-checkbox) {
  display: flex;
  margin-right: 0;
  height: 26px;
}

.role-panel-hint {
  margin-top: 8px;
  font-size: 12px;
  color: var(--app-text-secondary);
  line-height: 1.5;
}
</style>
