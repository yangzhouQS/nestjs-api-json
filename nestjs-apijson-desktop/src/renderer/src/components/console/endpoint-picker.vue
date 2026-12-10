<script setup lang="ts">
import { computed } from 'vue'
import { CONSOLE_ENDPOINTS, type ConsoleEndpoint } from '@renderer/stores/console-store'

interface Props {
  modelValue: ConsoleEndpoint
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: ConsoleEndpoint): void
}>()

const selection = computed<ConsoleEndpoint>({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value),
})
</script>

<template>
  <el-radio-group v-model="selection" size="small" class="endpoint-picker">
    <el-radio-button v-for="item in CONSOLE_ENDPOINTS" :key="item" :value="item">
      /{{ item }}
    </el-radio-button>
  </el-radio-group>
</template>

<style scoped>
.endpoint-picker {
  display: inline-flex;
  flex-wrap: wrap;
}
</style>
