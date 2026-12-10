<script setup lang="ts">
import { computed } from 'vue'

interface Props {
  code: number
  msg: string
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'resend-as-owner'): void
}>()

const title = computed(() =>
  props.code === 407 ? '当前身份被拒绝（407）' : '当前身份权限不足（403）',
)
</script>

<template>
  <el-alert type="warning" show-icon :closable="false" class="denied-hint">
    <template #title>
      <div class="denied-main">
        <span class="denied-text">{{ title }}{{ msg ? `：${msg}` : '' }}</span>
        <el-button type="primary" size="small" class="denied-action" @click="emit('resend-as-owner')">
          切换为 OWNER 重发
        </el-button>
      </div>
    </template>
  </el-alert>
</template>

<style scoped>
.denied-hint {
  margin-bottom: 12px;
}

.denied-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
}

.denied-text {
  word-break: break-all;
}
</style>
