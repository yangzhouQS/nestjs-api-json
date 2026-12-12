<script setup lang="ts">
/** 节点路径：从主表到当前节点的面包屑，点击切换正在编辑的节点（设计方案 5.3） */
import { computed } from 'vue'
import { useBuilderStore } from '@renderer/stores/builder-store'

const builderStore = useBuilderStore()

const segments = computed(() => {
  const path = builderStore.activePath
  return path.map((table, index) => ({ table, path: path.slice(0, index + 1) }))
})

const handleSelect = (path: string[]): void => {
  builderStore.setCurrentPath(path)
}
</script>

<template>
  <div v-if="segments.length > 0" class="node-path">
    <template v-for="(segment, index) in segments" :key="segment.table">
      <span v-if="index > 0" class="node-path-separator">›</span>
      <button
        class="node-path-item"
        :class="{ 'node-path-item-active': index === segments.length - 1 }"
        @click="handleSelect(segment.path)"
      >
        {{ segment.table }}
      </button>
    </template>
  </div>
</template>

<style scoped>
.node-path {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 12px;
  font-size: 13px;
}

.node-path-separator {
  color: var(--el-text-color-secondary);
}

.node-path-item {
  border: none;
  background: none;
  padding: 2px 4px;
  border-radius: 4px;
  font-size: 13px;
  color: var(--el-color-primary);
  cursor: pointer;
}

.node-path-item:hover {
  background: var(--el-fill-color-light);
}

.node-path-item-active {
  color: var(--el-text-color-primary);
  font-weight: 600;
  background: var(--el-fill-color-light);
}
</style>
