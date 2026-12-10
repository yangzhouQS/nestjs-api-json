<script setup lang="ts">
import { computed } from 'vue'
import type { ConsoleIdentity, ConsoleRole } from '@renderer/stores/console-store'

interface Props {
  modelValue: ConsoleIdentity
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: ConsoleIdentity): void
}>()

const ROLE_OPTIONS: Array<{ value: ConsoleRole; label: string }> = [
  { value: 'GUEST', label: '游客' },
  { value: 'LOGIN', label: 'LOGIN' },
  { value: 'OWNER', label: 'OWNER' },
  { value: 'ADMIN', label: 'ADMIN' },
]

const roleSelection = computed<ConsoleRole>({
  get: () => props.modelValue.role,
  set: (role) => emit('update:modelValue', { role, userId: props.modelValue.userId || 1 }),
})

const userIdSelection = computed<number>({
  get: () => props.modelValue.userId,
  set: (value) =>
    emit('update:modelValue', {
      role: props.modelValue.role,
      userId: Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1,
    }),
})

const needsUserId = computed(() => props.modelValue.role !== 'GUEST')
</script>

<template>
  <div class="identity-picker">
    <el-select v-model="roleSelection" class="identity-role">
      <el-option v-for="option in ROLE_OPTIONS" :key="option.value" :value="option.value" :label="option.label" />
    </el-select>
    <template v-if="needsUserId">
      <span class="identity-label">用户 ID</span>
      <el-input-number
        v-model="userIdSelection"
        :min="1"
        :step="1"
        step-strictly
        controls-position="right"
        class="identity-user-id"
      />
    </template>
  </div>
</template>

<style scoped>
.identity-picker {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.identity-role {
  width: 130px;
}

.identity-label {
  color: var(--app-text-secondary);
}

.identity-user-id {
  width: 110px;
}
</style>
