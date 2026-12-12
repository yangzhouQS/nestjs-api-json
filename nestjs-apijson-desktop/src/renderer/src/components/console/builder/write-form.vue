<script setup lang="ts">
/**
 * 写请求表单：新增、更新、删除（设计方案 5.4）。
 * 必填而未填的行、缺少定位条件或缺少修改字段时都计入未完成，发送被禁用。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { Delete, Plus } from '@element-plus/icons-vue'
import { useBuilderStore } from '@renderer/stores/builder-store'
import { useConsoleStore } from '@renderer/stores/console-store'
import { useSchemaStore } from '@renderer/stores/schema-store'
import { controlValueToJson, inferValueKind } from '@renderer/services/request-model'
import type { TableColumn } from '@shared/admin-protocol'
import ConditionBuilder from './condition-builder.vue'
import ValueInput from './value-input.vue'

interface Props {
  path: string[]
  table: string
  endpoint: 'post' | 'put' | 'delete'
}

const props = defineProps<Props>()

const builderStore = useBuilderStore()
const consoleStore = useConsoleStore()
const schemaStore = useSchemaStore()

const columns = computed(() => schemaStore.schemas[props.table]?.columns ?? [])

onMounted(() => {
  if (!schemaStore.schemas[props.table]) void schemaStore.getSchema(props.table)
})

// ---------- post：字段值表单 ----------
const batchCount = ref(1)
/** rows[行][列名] = 草稿文本；空串表示未填 */
const postDrafts = ref<Record<string, string>[]>([])

const writableColumns = computed(() => columns.value.filter((column) => !column.autoIncrement))
const requiredColumns = computed(() => writableColumns.value.filter((column) => !column.nullable))

const ensureRows = (): void => {
  while (postDrafts.value.length < batchCount.value) postDrafts.value.push({})
  postDrafts.value = postDrafts.value.slice(0, batchCount.value)
}

watch(batchCount, ensureRows, { immediate: true })

/** 外部文本里的数据字段回填到表单草稿（设计方案 4.2：模型重建后表单跟随） */
const draftText = (value: unknown): string =>
      value === null || value === undefined ? '' : String(value)

const rebuildPost = (): void => {
  const node = builderStore.resolveNode(props.path)
  if (builderStore.model.shape === 'batch') {
    postDrafts.value = builderStore.model.rows.map((row) =>
      Object.fromEntries(row.fields.map((field) => [field.column, draftText(field.value)])),
    )
    batchCount.value = Math.max(1, builderStore.model.rows.length)
    return
  }
  if (node && node.data.length > 0) {
    postDrafts.value = [Object.fromEntries(node.data.map((field) => [field.column, draftText(field.value)]))]
    batchCount.value = 1
  }
}

const rowComplete = (draft: Record<string, string>): boolean =>
  requiredColumns.value.every((column) => (draft[column.name] ?? '').trim() !== '')

const incompleteRowCount = computed(() => postDrafts.value.filter((draft) => !rowComplete(draft)).length)

const commitPost = (): void => {
  if (props.endpoint !== 'post') return
  if (batchCount.value > 1) {
    builderStore.replaceRows(
      postDrafts.value.map((draft) =>
        writableColumns.value
          .filter((column) => (draft[column.name] ?? '').trim() !== '')
          .map((column) => ({
            column: column.name,
            value: controlValueToJson(
              inferValueKind(column.type),
              parseColumnText(column, draft[column.name] ?? ''),
            ),
          })),
      ),
    )
    builderStore.setPending('post-required', incompleteRowCount.value)
  } else {
    const draft = postDrafts.value[0] ?? {}
    builderStore.replaceDataFields(
      writableColumns.value
        .filter((column) => (draft[column.name] ?? '').trim() !== '')
        .map((column) => ({
          column: column.name,
          value: controlValueToJson(
            inferValueKind(column.type),
            parseColumnText(column, draft[column.name] ?? ''),
          ),
        })),
    )
    builderStore.setPending('post-required', incompleteRowCount.value)
  }
}

const parseColumnText = (column: TableColumn, raw: string): unknown => {
  const result = parseControlTextByKind(inferValueKind(column.type), raw)
  return result
}

const parseControlTextByKind = (kind: string, raw: string): unknown => {
  if (kind === 'boolean') return raw === 'true' ? true : raw === 'false' ? false : raw
  if (kind === 'number') {
    const value = Number(raw)
    return raw.trim() !== '' && Number.isFinite(value) ? value : raw
  }
  return raw
}

const handlePostInput = (): void => {
  commitPost()
}

watch([postDrafts, batchCount, () => props.table], () => commitPost(), { deep: true })

watch(
  () => [props.path, builderStore.revision] as const,
  () => {
    rebuildPost()
    ensureRows()
    commitPost()
  },
  { immediate: true },
)

// ---------- put：修改的字段 ----------
const putChecked = ref<string[]>([])
const putDrafts = ref<Record<string, string>>({})

const putDataColumns = computed<TableColumn[]>(() =>
  columns.value.filter((column) => putChecked.value.includes(column.name) && column.name !== 'id'),
)

const commitPut = (): void => {
  if (props.endpoint !== 'put') return
  builderStore.replaceDataFields(
    putDataColumns.value
      .filter((column) => (putDrafts.value[column.name] ?? '').trim() !== '')
      .map((column) => ({
        column: column.name,
        value: controlValueToJson(
          inferValueKind(column.type),
          parseControlTextByKind(inferValueKind(column.type), putDrafts.value[column.name] ?? ''),
        ),
      })),
  )
  // 更新请求需要至少一个定位条件与至少一列修改字段（设计方案 5.4）
  const node = builderStore.resolveNode(props.path)
  const hasCondition = (node?.conditions.length ?? 0) > 0
  builderStore.setPending(
    'put-conditions',
    hasCondition ? 0 : 1,
  )
  builderStore.setPending('put-fields', putDataColumns.value.length > 0 ? 0 : 1)
}

const handlePutDraft = (): void => {
  commitPut()
}

watch([putChecked, putDrafts, () => props.table], () => commitPut(), { deep: true })

watch(
  () => [props.path, builderStore.revision] as const,
  () => {
    if (props.endpoint !== 'put') return
    const node = builderStore.resolveNode(props.path)
    putChecked.value = (node?.data ?? []).map((field) => field.column)
    const drafts: Record<string, string> = {}
    for (const field of node?.data ?? []) {
      drafts[field.column] = String(field.value ?? '')
    }
    putDrafts.value = drafts
    commitPut()
  },
  { immediate: true },
)

const putColumns = computed(() => columns.value.filter((column) => column.name !== 'id'))
</script>

<template>
  <!-- 新增：字段值表单（设计方案 5.4） -->
  <div v-if="endpoint === 'post'" class="write-form">
    <div
      v-for="(draft, rowIndex) in postDrafts"
      :key="rowIndex"
      class="write-post-row"
      :class="{ 'write-post-row-batch': batchCount > 1 }"
    >
      <div class="write-post-row-title">
        <template v-if="batchCount > 1">第 {{ rowIndex + 1 }} 行</template>
        <template v-else>新增记录</template>
        <el-button
          v-if="batchCount > 1"
          :icon="Delete"
          size="small"
          text
          type="danger"
          class="write-post-row-remove"
          @click="batchCount = Math.max(1, batchCount - 1)"
        />
      </div>
      <div v-if="writableColumns.length === 0" class="write-empty">该表没有可写的列</div>
      <div v-for="column in writableColumns" :key="column.name" class="write-field" :data-column="column.name">
        <span class="write-field-name">
          {{ column.name }}
          <span v-if="!column.nullable" class="write-required-mark">*</span>
          <span class="write-field-type">{{ column.type }}</span>
        </span>
        <el-input
          :model-value="draft[column.name] ?? ''"
          size="small"
          class="write-field-input"
          :placeholder="!column.nullable ? '必填' : column.name === 'id' ? '' : '值'"
          @update:model-value="(value: string) => { draft[column.name] = value; handlePostInput() }"
        />
      </div>
    </div>
    <div class="write-footer">
      <el-button :icon="Plus" size="small" @click="batchCount = Math.min(50, batchCount + 1)">添加一行</el-button>
      <span v-if="batchCount > 1" class="write-batch-hint">
        批量写入 {{ batchCount }} 行
        <el-button size="small" text @click="batchCount = Math.max(1, batchCount - 1)">减少</el-button>
      </span>
      <span v-if="incompleteRowCount > 0" class="write-pending-hint">
        {{ incompleteRowCount }} 行存在必填字段未填，发送已禁用
      </span>
    </div>
  </div>

  <!-- 更新：上半部分定位条件，下半部分修改字段（设计方案 5.4） -->
  <div v-else-if="endpoint === 'put'" class="write-form">
    <div class="write-section-title">定位条件</div>
    <ConditionBuilder
      :path="props.path"
      :table="table"
      :locator-mode="true"
      :require-one="true"
      pending-source="put-condition-drafts"
    />
    <div class="write-section-title">要修改的字段</div>
    <div class="write-put-fields">
      <el-select v-model="putChecked" multiple filterable size="small" class="write-put-select" placeholder="选择要修改的列">
        <el-option v-for="column in putColumns" :key="column.name" :value="column.name" :label="column.name" />
      </el-select>
      <div v-for="column in putDataColumns" :key="column.name" class="write-field" :data-column="column.name">
        <span class="write-field-name">
          {{ column.name }}
          <span class="write-field-type">{{ column.type }}</span>
        </span>
        <ValueInput
          :kind="inferValueKind(column.type)"
          operator="eq"
          :initial="putDrafts[column.name]"
          @commit="(value) => { putDrafts[column.name] = value === null ? '' : String(value); handlePutDraft() }"
        />
      </div>
      <div v-if="putChecked.length > 0 && putDataColumns.length === 0" class="write-empty">
        所选列都不能修改（只选了 id；更新请求里 id 是定位条件）
      </div>
      <div v-if="putDataColumns.length === 0" class="write-pending-hint">至少勾选一列要修改的字段</div>
    </div>
  </div>

  <!-- 删除：只有条件区域（设计方案 5.4） -->
  <div v-else class="write-form">
    <el-alert
      class="write-delete-hint"
      title="将删除所有满足条件的记录。"
      type="error"
      :closable="false"
    />
    <ConditionBuilder
      :path="props.path"
      :table="table"
      :require-one="true"
      pending-source="delete-conditions"
    />
  </div>
</template>

<style scoped>
.write-post-row {
  margin-bottom: 12px;
}

.write-post-row-batch {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  padding: 8px;
}

.write-post-row-title {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-bottom: 6px;
  display: flex;
  justify-content: space-between;
}

.write-post-row-remove {
  margin-left: auto;
}

.write-field {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.write-field-name {
  width: 150px;
  flex: none;
  font-size: 13px;
}

.write-required-mark {
  color: var(--el-color-danger);
}

.write-field-type {
  margin-left: 6px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
}

.write-field-input,
.write-field :deep(.value-input) {
  flex: 1;
}

.write-footer {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
  flex-wrap: wrap;
}

.write-batch-hint,
.write-pending-hint {
  font-size: 12px;
}

.write-pending-hint {
  color: var(--el-color-danger);
}

.write-empty {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  padding: 4px 0;
}

.write-section-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 8px;
}

.write-put-fields {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.write-put-select {
  max-width: 360px;
}

.write-delete-hint {
  margin-bottom: 12px;
}
</style>




