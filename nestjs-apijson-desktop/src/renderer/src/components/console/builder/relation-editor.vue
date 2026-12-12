<script setup lang="ts">
/** 关联列表：子表与连接的展示、编辑与删除（设计方案 5.3、5.6） */
import { computed, onMounted, ref } from 'vue'
import { Delete, Plus } from '@element-plus/icons-vue'
import { ElMessageBox } from 'element-plus'
import { useBuilderStore } from '@renderer/stores/builder-store'
import { useSchemaStore } from '@renderer/stores/schema-store'
import type { JoinType } from '@renderer/services/request-model'
import RelationDialog from './relation-dialog.vue'

interface Props {
  path: string[]
  table: string
}

const props = defineProps<Props>()

const builderStore = useBuilderStore()
const schemaStore = useSchemaStore()

const dialogVisible = ref(false)

onMounted(() => {
  if (!schemaStore.loaded) void schemaStore.ensureLoaded()
})

const relations = computed(() => builderStore.resolveNode(props.path)?.relations ?? [])

const joinTypeLabels: Record<JoinType, string> = {
  APP: '应用连接',
  LEFT: '左连接',
  INNER: '内连接',
  RIGHT: '右连接',
  FULL: '全连接',
}

const childLabel = (relation: Extract<(typeof relations.value)[number], { kind: 'child' }>): string => {
  const link = relation.link
  return link ? `${relation.table}.${link.column} = ${props.table}.${link.field}` : relation.table
}

const childCount = (table: string): number => {
  const relation = relations.value.find((item) => item.kind === 'child' && item.table === table)
  return relation && relation.kind === 'child' ? relation.node.relations.length : 0
}

const handleRemove = (table: string): void => {
  const relation = relations.value.find((item) => item.table === table)
  const childCountValue = relation?.kind === 'child' ? relation.node.relations.length : 0
  const doRemove = (): void => {
    builderStore.removeRelation(props.path, table)
  }
  if (childCountValue > 0) {
    void ElMessageBox.confirm(
      `该关联下还有 ${childCountValue} 个子关联，删除将一并移除。`,
      `删除关联 ${table}`,
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' },
    )
      .then(doRemove)
      .catch(() => undefined)
  } else {
    doRemove()
  }
}

const handleChildLink = (table: string, column: string): void => {
  const relation = relations.value.find((item) => item.kind === 'child' && item.table === table)
  if (!relation || relation.kind !== 'child' || !relation.link) return
  builderStore.updateChildLink(props.path, table, { column, field: relation.link.field })
}
</script>

<template>
  <div class="relation-editor">
    <div v-for="relation in relations" :key="relation.table" class="relation-row">
      <template v-if="relation.kind === 'child'">
        <span class="relation-text">
          子表 <code>{{ relation.table }}</code>，<code>{{ childLabel(relation) }}</code>
        </span>
        <el-input
          v-if="relation.link"
          :model-value="relation.link.column"
          size="small"
          class="relation-link-input"
          placeholder="关联列"
          @update:model-value="(value: string) => handleChildLink(relation.table, value)"
        />
      </template>
      <template v-else>
        <span class="relation-text">
          {{ joinTypeLabels[relation.type] }} <code>{{ relation.table }}</code>，<code>{{ relation.table }}.{{ relation.field }} = {{ props.table }}.{{ relation.mainField }}</code>
        </span>
        <el-select
          :model-value="relation.type"
          size="small"
          class="relation-type-input"
          @update:model-value="(value: unknown) => builderStore.updateJoinRelation(props.path, relation.table, { type: value as JoinType })"
        >
          <el-option v-for="(label, type) in joinTypeLabels" :key="type" :value="type" :label="label" />
        </el-select>
      </template>
      <el-button :icon="Delete" size="small" text type="danger" @click="handleRemove(relation.table)" />
    </div>
    <div v-if="relations.length === 0" class="relation-empty">还没有关联</div>
    <el-button :icon="Plus" size="small" @click="dialogVisible = true">添加关联</el-button>

    <RelationDialog
      v-model:visible="dialogVisible"
      :path="props.path"
      :table="props.table"
    />
  </div>
</template>

<style scoped>
.relation-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}

.relation-text {
  font-size: 13px;
}

.relation-text code {
  background: var(--el-fill-color-light);
  padding: 0 4px;
  border-radius: 3px;
  font-size: 12px;
}

.relation-link-input {
  width: 120px;
}

.relation-type-input {
  width: 110px;
}

.relation-empty {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-bottom: 8px;
}
</style>

