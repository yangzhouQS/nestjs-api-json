<script setup lang="ts">
/**
 * 选表浮层：供节点头部与添加关联对话框复用（设计方案 7.1）。
 * 面板内容与左侧表目录一致，外层通常套在 el-popover / el-dialog 中。
 */
import TableCatalog from './table-catalog.vue'

interface Props {
  selected?: string | null
  role?: string
  readOperation?: 'get' | 'gets'
}

withDefaults(defineProps<Props>(), {
  selected: null,
  role: 'GUEST',
  readOperation: 'get',
})

const emit = defineEmits<{
  (e: 'select', table: string): void
}>()
</script>

<template>
  <div class="table-select">
    <TableCatalog
      :selected="selected"
      :role="role"
      :read-operation="readOperation"
      @select="(table: string) => emit('select', table)"
    />
  </div>
</template>

<style scoped>
.table-select {
  width: 240px;
  height: 288px;
}
</style>
