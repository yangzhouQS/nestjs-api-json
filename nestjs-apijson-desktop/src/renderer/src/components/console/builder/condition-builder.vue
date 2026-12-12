<script setup lang="ts">
/**
 * 条件列表：管理行的增删与未完成状态（设计方案 5.3、4.4）。
 * 未完成的行只存在于界面草稿，不写入文本；行与行之间是与的关系。
 */
import { computed, ref, watch } from 'vue'
import { Plus } from '@element-plus/icons-vue'
import { useBuilderStore } from '@renderer/stores/builder-store'
import { useSchemaStore } from '@renderer/stores/schema-store'
import { isConditionComplete } from './condition-utils'
import type { OperatorId } from '@renderer/services/request-model'
import ConditionRow from './condition-row.vue'
import type { ConditionDraft } from './condition-row.vue'

interface Props {
  path: string[]
  table: string
  locatorMode?: boolean
  /** 空提示：至少要有一个完成的条件 */
  requireOne?: boolean
  pendingSource?: string
}

const props = defineProps<Props>()

const builderStore = useBuilderStore()
const schemaStore = useSchemaStore()

const drafts = ref<ConditionDraft[]>([])
let draftSeq = 0

const pendingSource = computed(() => props.pendingSource ?? `conditions-${props.path.join('/')}`)

const columns = computed(() => schemaStore.schemas[props.table]?.columns ?? [])

const toDraft = (column: string, operator: OperatorId, value: unknown): ConditionDraft => {
  draftSeq += 1
  const draft: ConditionDraft = { key: `draft-${draftSeq}`, column, operator, value, complete: true }
  draft.complete = isConditionComplete(draft)
  return draft
}

const rebuild = (): void => {
  const node = builderStore.resolveNode(props.path)
  drafts.value = (node?.conditions ?? []).map((condition) =>
    toDraft(condition.column, condition.operator, condition.value),
  )
}

watch(
  () => [builderStore.revision, props.path] as const,
  () => rebuild(),
  { immediate: true, deep: true },
)

const syncToModel = (): void => {
  const complete = drafts.value.filter((draft) => draft.complete)
  const incomplete = drafts.value.length - complete.length
  builderStore.replaceConditions(
    props.path,
    complete.map((draft) => ({ column: draft.column, operator: draft.operator, value: draft.value })),
  )
  builderStore.setPending(pendingSource.value, incomplete)
}

const handlePatch = (key: string, patch: Partial<ConditionDraft>): void => {
  const draft = drafts.value.find((item) => item.key === key)
  if (!draft) {
    return
  }
  Object.assign(draft, patch)
  draft.complete = isConditionComplete(draft)
  syncToModel()
}

const handleRemove = (key: string): void => {
  drafts.value = drafts.value.filter((item) => item.key !== key)
  syncToModel()
}

const addCondition = (): void => {
  drafts.value.push({ key: `draft-new-${Date.now()}-${draftSeq}`, column: '', operator: 'eq', value: null, complete: false })
  syncToModel()
}

const incompleteCount = computed(() => drafts.value.filter((draft) => !draft.complete).length)
const hasComplete = computed(() => drafts.value.some((draft) => draft.complete))
</script>

<template>
  <div class="condition-builder">
    <ConditionRow
      v-for="draft in drafts"
      :key="draft.key"
      :draft="draft"
      :columns="columns"
      :locator-mode="locatorMode"
      @patch="(patch) => handlePatch(draft.key, patch)"
      @remove="handleRemove(draft.key)"
    />
    <div class="condition-footer">
      <el-button :icon="Plus" size="small" @click="addCondition">添加条件</el-button>
      <span v-if="requireOne && !hasComplete" class="condition-require-hint">至少需要一个完成的条件</span>
      <span v-else-if="incompleteCount > 0" class="condition-require-hint">
        还有 {{ incompleteCount }} 行未完成，发送已禁用
      </span>
    </div>
  </div>
</template>

<style scoped>
.condition-footer {
  display: flex;
  align-items: center;
  gap: 12px;
}

.condition-require-hint {
  color: var(--el-color-danger);
  font-size: 12px;
}
</style>
