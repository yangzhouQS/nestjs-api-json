<script setup lang="ts">
/** 高级写法提示：构建器未显示但已原样保留的内容（设计方案 5.3） */
import { computed } from 'vue'
import { useBuilderStore } from '@renderer/stores/builder-store'

const props = defineProps<{
  path: string[]
}>()

const emit = defineEmits<{
  (e: 'goto-json'): void
}>()

const builderStore = useBuilderStore()

const count = computed(() => {
  const node = builderStore.resolveNode(props.path)
  let total = 0
  if (node) {
    total += Object.keys(node.extras).length
    total += node.extraColumns.length
    total += node.extraJoins.length
  }
  total += Object.keys(builderStore.model.extras).length
  total += Object.keys(builderStore.model.extraTables).length
  return total
})
</script>

<template>
  <div v-if="count > 0" class="extras-banner">
    <span>有 {{ count }} 项高级写法未在构建器中显示，已原样保留。</span>
    <el-button size="small" text type="primary" @click="emit('goto-json')">查看 JSON</el-button>
  </div>
</template>

<style scoped>
.extras-banner {
  margin-top: 12px;
  padding: 6px 10px;
  background: var(--el-fill-color-light);
  border-radius: 4px;
  font-size: 12px;
  color: var(--el-text-color-regular);
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
