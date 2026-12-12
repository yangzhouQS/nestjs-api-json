<script setup lang="ts">
/** 添加关联对话框：子表页签与连接页签（设计方案 5.6）；推断只用于预填，所有字段可手动修改 */
import { computed, ref, watch } from 'vue'
import { useBuilderStore } from '@renderer/stores/builder-store'
import { useSchemaStore } from '@renderer/stores/schema-store'
import { findForeignColumnTo, listChildTableCandidates } from '@renderer/services/request-model'
import type { JoinType } from '@renderer/services/request-model'

interface Props {
  visible: boolean
  path: string[]
  table: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
}>()

const builderStore = useBuilderStore()
const schemaStore = useSchemaStore()

const activeTab = ref<'child' | 'join'>('child')
const childCandidates = ref<Array<{ table: string; column: string }>>([])
const childTable = ref('')
const childColumn = ref('')
const childField = ref('')

const joinType = ref<JoinType>('LEFT')
const joinTable = ref('')
const joinMainField = ref('')
const joinField = ref('')
const joinSuggestions = ref<Array<{ column: string; field: string } | null>>([])

const joinTypeOptions: Array<{ value: JoinType; label: string }> = [
  { value: 'APP', label: '应用连接' },
  { value: 'LEFT', label: '左连接' },
  { value: 'INNER', label: '内连接' },
  { value: 'RIGHT', label: '右连接' },
  { value: 'FULL', label: '全连接' },
]

const joinColumns = computed(() => schemaStore.schemas[joinTable.value]?.columns ?? [])
const currentColumns = computed(() => schemaStore.schemas[props.table]?.columns ?? [])

const visibleModel = computed({
  get: () => props.visible,
  set: (value: boolean) => emit('update:visible', value),
})

watch(
  () => props.visible,
  async (visible) => {
    if (!visible) return
    if (!schemaStore.loaded) await schemaStore.ensureLoaded()
    await schemaStore.ensureAllSchemas()
    childCandidates.value = listChildTableCandidates(
      props.table,
      schemaStore.tableNames,
      (name) => schemaStore.schemas[name],
    )
    const first = childCandidates.value[0]
    childTable.value = first?.table ?? ''
    childColumn.value = first?.column ?? ''
    childField.value = schemaStore.primaryColumnOf(props.table) ?? 'id'
    joinTable.value = ''
    joinMainField.value = ''
    joinField.value = ''
    activeTab.value = childCandidates.value.length > 0 ? 'child' : 'join'
  },
)

const childTableColumns = computed(() => schemaStore.schemas[childTable.value]?.columns ?? [])

const prefillJoin = (): void => {
  joinMainField.value = ''
  joinField.value = ''
  if (!joinTable.value) return
  const reversed = findForeignColumnTo(joinTable.value, props.table, (name) => schemaStore.schemas[name])
  if (reversed) {
    joinField.value = reversed.column
    joinMainField.value = reversed.field
    return
  }
  // 无外键时给出当前表主键与副表常见字段预填
  joinMainField.value = schemaStore.primaryColumnOf(props.table) ?? 'id'
  joinField.value = schemaStore.schemas[joinTable.value]?.columns[0]?.name ?? ''
}

const joinReverseOptions = computed(() => {
  const reversed = findForeignColumnTo(joinTable.value, props.table, (name) => schemaStore.schemas[name])
  return reversed ? [reversed] : []
})

const submitChild = (): void => {
  if (!childTable.value || !childColumn.value || !childField.value) return
  builderStore.addChildRelation(
    props.path,
    { table: childTable.value, column: childColumn.value },
    childField.value,
  )
  emit('update:visible', false)
}

const submitJoin = (): void => {
  if (!joinTable.value || !joinMainField.value || !joinField.value) return
  builderStore.addJoinRelation(props.path, joinType.value, joinTable.value, joinMainField.value, joinField.value)
  emit('update:visible', false)
}

const submit = (): void => {
  if (activeTab.value === 'child') submitChild()
  else submitJoin()
}

const canSubmit = computed(() =>
  activeTab.value === 'child'
    ? Boolean(childTable.value && childColumn.value && childField.value)
    : Boolean(joinTable.value && joinMainField.value && joinField.value),
)
</script>

<template>
  <el-dialog v-model="visibleModel" title="添加关联" width="520px" :close-on-click-modal="false">
    <el-tabs v-model="activeTab">
      <el-tab-pane label="子表" name="child">
        <div v-if="childCandidates.length === 0" class="relation-dialog-empty">
          没有推断出子表候选；仍可在连接页签手动添加关联。
        </div>
        <template v-else>
          <div class="relation-dialog-field">
            <span class="relation-dialog-label">子表</span>
            <el-select v-model="childTable" size="small" filterable @change="childColumn = childCandidates.find((item) => item.table === childTable)?.column ?? ''">
              <el-option v-for="item in childCandidates" :key="item.table" :value="item.table" :label="`${item.table}（${item.column}）`" />
            </el-select>
          </div>
          <div class="relation-dialog-field">
            <span class="relation-dialog-label">子表关联列</span>
            <el-select v-model="childColumn" size="small" filterable>
              <el-option v-for="column in childTableColumns" :key="column.name" :value="column.name" :label="column.name" />
            </el-select>
          </div>
          <div class="relation-dialog-field">
            <span class="relation-dialog-label">当前表被引用列</span>
            <el-select v-model="childField" size="small" filterable>
              <el-option v-for="column in currentColumns" :key="column.name" :value="column.name" :label="column.name" />
            </el-select>
          </div>
        </template>
      </el-tab-pane>
      <el-tab-pane label="连接" name="join">
        <div class="relation-dialog-field">
          <span class="relation-dialog-label">连接类型</span>
          <el-select v-model="joinType" size="small">
            <el-option v-for="option in joinTypeOptions" :key="option.value" :value="option.value" :label="option.label" />
          </el-select>
        </div>
        <div class="relation-dialog-field">
          <span class="relation-dialog-label">副表</span>
          <el-select v-model="joinTable" size="small" filterable @change="prefillJoin">
            <el-option v-for="name in schemaStore.tableNames" :key="name" :value="name" :label="name" />
          </el-select>
        </div>
        <div class="relation-dialog-field">
          <span class="relation-dialog-label">主表字段</span>
          <el-select v-model="joinMainField" size="small" filterable>
            <el-option v-for="column in currentColumns" :key="column.name" :value="column.name" :label="column.name" />
          </el-select>
        </div>
        <div class="relation-dialog-field">
          <span class="relation-dialog-label">副表字段</span>
          <el-select v-model="joinField" size="small" filterable>
            <el-option v-for="column in joinColumns" :key="column.name" :value="column.name" :label="column.name" />
            <el-option v-for="option in joinReverseOptions" :key="`ref-${option.column}`" :value="option.column" :label="`${option.column}（推断外键）`" />
          </el-select>
        </div>
      </el-tab-pane>
    </el-tabs>
    <template #footer>
      <el-button size="small" @click="emit('update:visible', false)">取消</el-button>
      <el-button size="small" type="primary" :disabled="!canSubmit" @click="submit">添加</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.relation-dialog-field {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.relation-dialog-label {
  width: 110px;
  flex: none;
  font-size: 13px;
  color: var(--el-text-color-regular);
}

.relation-dialog-field :deep(.el-select) {
  flex: 1;
}

.relation-dialog-empty {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  padding: 8px 0;
}
</style>

