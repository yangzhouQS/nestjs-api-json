<script setup lang="ts">
/**
 * 字段勾选：初始全选不生成 @column，取消任意一列后进入显式模式（设计方案 5.3）。
 * 有连接时多出一组关联表字段，勾选后生成 表.列 形式的项。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useBuilderStore } from '@renderer/stores/builder-store'
import { useSchemaStore } from '@renderer/stores/schema-store'
import { inferForeignKey, type ForeignKeyRef } from '@renderer/services/request-model'

interface Props {
  path: string[]
  table: string
  /** 是否出现关联表字段分组（存在应用/左/内/右/全连接时） */
  withJoinFields?: boolean
}

const props = defineProps<Props>()

const builderStore = useBuilderStore()
const schemaStore = useSchemaStore()

const keyword = ref('')
const page = ref(1)
const PAGE_SIZE = 50
const fkByColumn = ref<Record<string, ForeignKeyRef>>({})

const schema = computed(() => schemaStore.schemas[props.table])
const columns = computed(() => schema.value?.columns ?? [])

/** 应用连接的副表名集合 */
const joinTables = computed(() =>
  (builderStore.resolveNode(props.path)?.relations ?? [])
    .filter((relation) => relation.kind === 'join' && relation.type !== 'APP')
    .map((relation) => (relation.kind === 'join' ? relation.table : '')),
)

const checked = computed<Set<string>>(() => {
  const node = builderStore.resolveNode(props.path)
  if (!node) return new Set()
  if (node.fields.mode === 'all') {
    return new Set(columns.value.map((column) => column.name))
  }
  return new Set(node.fields.picks.map((pick) => pick.expression))
})

const joinChecked = computed<Set<string>>(() => {
  const node = builderStore.resolveNode(props.path)
  if (!node || node.fields.mode === 'all') return new Set()
  return new Set(node.fields.picks.map((pick) => pick.expression).filter((expression) => expression.includes('.')))
})

const filtered = computed(() => {
  const key = keyword.value.trim().toLowerCase()
  const list = key ? columns.value.filter((column) => column.name.toLowerCase().includes(key)) : columns.value
  const start = (page.value - 1) * PAGE_SIZE
  return { pageList: list.slice(start, start + PAGE_SIZE), total: list.length }
})

const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.total / PAGE_SIZE)))

watch([keyword, () => props.table], () => {
  page.value = 1
})

onMounted(async () => {
  await schemaStore.getSchema(props.table)
  try {
    await schemaStore.ensureAllSchemas()
  } catch {
    // 推断失败只影响外键标记，不影响勾选
  }
  refreshFk()
})

const refreshFk = (): void => {
  const map: Record<string, ForeignKeyRef> = {}
  for (const column of columns.value) {
    const ref = inferForeignKey(column.name, schemaStore.tableNames, (name) => schemaStore.schemas[name])
    if (ref) map[column.name] = ref
  }
  fkByColumn.value = map
}

watch(
  () => [schemaStore.schemas, props.table] as const,
  () => refreshFk(),
  { deep: true },
)

const applyPicks = (expressions: string[]): void => {
  if (columns.value.length > 0 && expressions.length === columns.value.length && expressions.every((expression) => !expression.includes('.'))) {
    builderStore.setFieldsAll(props.path)
    return
  }
  builderStore.setFieldsExplicit(props.path, expressions)
}

const toggle = (expression: string, checkedNext: boolean): void => {
  const current = checked.value.has(expression)
  if (current === checkedNext) return
  const next = new Set(checked.value)
  if (checkedNext) {
    next.add(expression)
  } else {
    next.delete(expression)
  }
  applyPicks([...next])
}

const toggleJoin = (expression: string, checkedNext: boolean): void => {
  const current = joinChecked.value.has(expression)
  if (current === checkedNext) return
  const next = new Set(joinChecked.value)
  if (checkedNext) {
    next.add(expression)
  } else {
    next.delete(expression)
  }
  builderStore.setFieldsExplicit(props.path, [...next])
}

const selectAll = (): void => {
  builderStore.setFieldsAll(props.path)
}

const clearAll = (): void => {
  builderStore.setFieldsExplicit(props.path, [])
}

const extraColumns = computed(() => builderStore.resolveNode(props.path)?.extraColumns ?? [])
</script>

<template>
  <div class="field-picker">
    <div class="field-toolbar">
      <el-input v-model="keyword" size="small" placeholder="搜索字段" clearable class="field-search" />
      <el-button size="small" @click="selectAll">全选</el-button>
      <el-button size="small" @click="clearAll">清空</el-button>
      <span class="field-summary">已选 {{ checked.size }}/{{ columns.length }}</span>
    </div>
    <div v-if="!schema && schemaStore.schemaLoading[table]" class="field-state">正在加载表结构…</div>
    <div v-else-if="schemaStore.schemaErrors[table]" class="field-state">
      <span>{{ schemaStore.schemaErrors[table] }}</span>
      <el-button size="small" @click="schemaStore.getSchema(table)">重试</el-button>
    </div>
    <template v-else>
      <div class="field-list">
        <el-checkbox
          v-for="column in filtered.pageList"
          :key="column.name"
          :model-value="checked.has(column.name)"
          @update:model-value="(value: unknown) => toggle(column.name, value === true)"
        >
          <span class="field-name">{{ column.name }}</span>
          <span class="field-type">{{ column.type }}</span>
          <el-tag v-if="column.primaryKey" size="small" type="info" class="field-mark">主键</el-tag>
          <el-tooltip v-if="fkByColumn[column.name]" :content="`外键 → ${fkByColumn[column.name].targetTable}.${fkByColumn[column.name].targetField}`">
            <el-tag size="small" type="warning" class="field-mark">FK</el-tag>
          </el-tooltip>
        </el-checkbox>
        <div v-if="filtered.total === 0" class="field-state">没有匹配的字段</div>
      </div>
      <el-pagination
        v-if="filtered.total > PAGE_SIZE"
        v-model:current-page="page"
        size="small"
        layout="prev, pager, next"
        :page-size="PAGE_SIZE"
        :total="filtered.total"
        class="field-page"
      />
      <template v-if="withJoinFields && joinTables.length > 0">
        <div class="field-join-title">关联表字段</div>
        <div class="field-list">
          <template v-for="table in joinTables" :key="table">
            <el-checkbox
              v-for="column in schemaStore.schemas[table]?.columns ?? []"
              :key="`${table}.${column.name}`"
              :model-value="joinChecked.has(`${table}.${column.name}`)"
              @update:model-value="(value: unknown) => toggleJoin(`${table}.${column.name}`, value === true)"
            >
              <span class="field-name">{{ table }}.{{ column.name }}</span>
            </el-checkbox>
          </template>
        </div>
      </template>
      <div v-if="extraColumns.length > 0" class="field-extras">
        <span class="field-extras-title">表达式（在 JSON 中编辑）：</span>
        <el-tag v-for="item in extraColumns" :key="item" size="small" type="info" class="field-extras-tag">
          {{ item }}
        </el-tag>
      </div>
    </template>
  </div>
</template>

<style scoped>
.field-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.field-search {
  width: 160px;
}

.field-summary {
  margin-left: auto;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.field-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 220px;
  overflow-y: auto;
}

.field-list :deep(.el-checkbox) {
  margin-right: 0;
  height: 24px;
}

.field-name {
  font-size: 13px;
}

.field-type {
  margin-left: 8px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
}

.field-mark {
  margin-left: 6px;
}

.field-state {
  padding: 8px 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  display: flex;
  align-items: center;
  gap: 8px;
}

.field-page {
  margin-top: 8px;
}

.field-join-title {
  margin: 12px 0 4px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.field-extras {
  margin-top: 12px;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.field-extras-title {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.field-extras-tag {
  font-family: monospace;
}
</style>

