<script setup lang="ts">
/** 节点头部：表名、形态切换、无读权限提示（设计方案 5.3） */
import { computed, ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import { ArrowDown } from '@element-plus/icons-vue'
import { linkedEndpoint, useBuilderStore } from '@renderer/stores/builder-store'
import { useConsoleStore } from '@renderer/stores/console-store'
import { useSchemaStore } from '@renderer/stores/schema-store'
import TableSelect from './table-select.vue'

const props = defineProps<{
  path: string[]
  table: string
  shape: 'object' | 'array'
}>()

const builderStore = useBuilderStore()
const consoleStore = useConsoleStore()
const schemaStore = useSchemaStore()

const selectVisible = ref(false)

const isRoot = computed(() => props.path.length === 1)
const endpoint = computed(() => consoleStore.endpoint)
/** 形态切换只在读取端点显示；子表形态固定为数组，不显示 */
const shapeSwitchable = computed(
  () => isRoot.value && ['get', 'head', 'gets', 'heads'].includes(endpoint.value),
)

const readable = computed(() =>
  schemaStore.canRead(props.table, consoleStore.identity.role, props.shape),
)

const nextShape = computed(() => (props.shape === 'object' ? 'array' : 'object'))

const handleShapeSwitch = (): void => {
  const target = linkedEndpoint(endpoint.value, nextShape.value)
  consoleStore.setEndpoint(target)
  builderStore.conformToEndpoint()
}

const handleSelectTable = (table: string): void => {
  selectVisible.value = false
  if (table === props.table) return
  const node = builderStore.resolveNode(props.path)
  const hasContent = (node?.conditions.length ?? 0) > 0 || (node?.relations.length ?? 0) > 0
  const doReplace = (): void => {
    builderStore.selectRootTable(table)
  }
  if (hasContent) {
    void ElMessageBox.confirm(
      `更换主表将清空当前节点的字段、条件、排序与关联。`,
      `更换主表为 ${table}`,
      { confirmButtonText: '更换', cancelButtonText: '取消', type: 'warning' },
    )
      .then(doReplace)
      .catch(() => undefined)
  } else {
    doReplace()
  }
}

const switchToOwner = (): void => {
  consoleStore.setIdentity({ role: 'OWNER', userId: Math.max(1, consoleStore.identity.userId) })
}
</script>

<template>
  <div class="node-header">
    <el-popover v-if="isRoot" :visible="selectVisible" placement="bottom-start" :width="260" trigger="click">
      <template #reference>
        <el-button size="small" class="node-table-button" @click="selectVisible = !selectVisible">
          {{ table }}
          <el-icon class="node-table-caret"><ArrowDown /></el-icon>
        </el-button>
      </template>
      <TableSelect :selected="table" :role="consoleStore.identity.role" @select="handleSelectTable" />
    </el-popover>
    <span v-else class="node-table-name">{{ table }}</span>

    <el-radio-group
      v-if="shapeSwitchable"
      :model-value="shape"
      size="small"
      class="node-shape"
      @update:model-value="handleShapeSwitch"
    >
      <el-radio-button value="object">单对象</el-radio-button>
      <el-radio-button value="array">数组</el-radio-button>
    </el-radio-group>

    <el-alert
      v-if="!readable"
      class="node-denied"
      :title="`当前身份无 ${table} 的读权限，请求会被拒绝。`"
      type="warning"
      :closable="false"
    >
      <el-button size="small" type="primary" plain @click="switchToOwner">切换为 OWNER</el-button>
    </el-alert>
  </div>
</template>

<style scoped>
.node-header {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.node-table-button {
  font-weight: 600;
}

.node-table-caret {
  margin-left: 4px;
}

.node-table-name {
  font-weight: 600;
  font-size: 14px;
}

.node-shape {
  margin-left: 4px;
}

.node-denied {
  width: 100%;
}

.node-denied :deep(.el-alert__title) {
  display: inline;
  margin-right: 12px;
}
</style>
