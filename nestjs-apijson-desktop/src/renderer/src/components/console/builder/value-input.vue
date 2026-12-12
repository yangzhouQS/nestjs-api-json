<script setup lang="ts">
/**
 * 值输入控件：控件类型由列类型决定，值形态由运算符决定（设计方案 5.5）。
 * 输入草稿保存在本地，值合法后才向父级提交，未完成的输入不进入模型。
 */
import { computed, ref, watch } from 'vue'
import { controlValueToJson, parseControlText } from '@renderer/services/request-model'
import type { OperatorId, ValueKind } from '@renderer/services/request-model'

interface Props {
  kind: ValueKind
  operator: OperatorId
  /** 模型或草稿里的初始值 */
  initial?: unknown
  /** 占位提示 */
  placeholder?: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: 'commit', value: unknown, complete: boolean): void
}>()

const text = ref('')
const textB = ref('')
const listValues = ref<string[]>([])
const boolValue = ref('')

const isNone = computed(() => props.operator === 'isNull' || props.operator === 'notNull')
const isPair = computed(() => props.operator === 'between' || props.operator === 'notBetween')
const isList = computed(() => props.operator === 'in' || props.operator === 'notIn')
const isSingle = computed(() => !isNone.value && !isPair.value && !isList.value)
const isBool = computed(() => props.kind === 'boolean')

watch(
  () => [props.initial, props.operator] as const,
  () => {
    const initial = props.initial
    if (isPair.value && Array.isArray(initial) && initial.length === 2) {
      text.value = String(initial[0] ?? '')
      textB.value = String(initial[1] ?? '')
    } else if (isList.value && Array.isArray(initial)) {
      listValues.value = initial.map((item) => String(item))
    } else if (isBool.value && isSingle.value) {
      boolValue.value = initial === true ? 'true' : initial === false ? 'false' : ''
    } else if (isSingle.value) {
      text.value = initial === null || initial === undefined ? '' : String(initial)
    }
  },
  { immediate: true },
)

const parseNumberLike = (raw: string): { ok: boolean; value: unknown } => {
  const result = parseControlText(props.kind, raw)
  return { ok: result.ok, value: result.value }
}

const emitSingle = (raw: string): void => {
  if (isBool.value) {
    if (boolValue.value === '') {
      emit('commit', null, false)
      return
    }
    emit('commit', boolValue.value === 'true', true)
    return
  }
  const result = parseNumberLike(raw)
  emit('commit', result.value, result.ok)
}

const handleBoolChange = (): void => {
  emitSingle('')
}

const handleText = (): void => {
  emitSingle(text.value)
}

const handlePair = (): void => {
  const first = parseNumberLike(text.value)
  const second = parseNumberLike(textB.value)
  if (first.ok && second.ok) {
    emit('commit', [controlValueToJson(props.kind, first.value), controlValueToJson(props.kind, second.value)], true)
  } else {
    emit('commit', null, false)
  }
}

const handleList = (): void => {
  if (listValues.value.length === 0) {
    emit('commit', null, false)
    return
  }
  const converted = listValues.value.map((item) => parseControlText(props.kind, item))
  if (converted.every((item) => item.ok)) {
    emit('commit', converted.map((item) => item.value), true)
  } else {
    emit('commit', null, false)
  }
}

const inputType = computed(() => (props.kind === 'number' ? 'number' : 'text'))
</script>

<template>
  <div v-if="isNone" class="value-input-none">不填值</div>
  <el-select
    v-else-if="isBool && isSingle"
    :model-value="boolValue"
    size="small"
    class="value-input"
    placeholder="选择值"
    @update:model-value="boolValue = String($event); handleBoolChange()"
  >
    <el-option label="true" value="true" />
    <el-option label="false" value="false" />
  </el-select>
  <template v-else-if="isPair">
    <el-input
      :model-value="text"
      :type="inputType"
      size="small"
      class="value-input value-input-pair"
      :placeholder="placeholder ?? '起始值'"
      @update:model-value="text = String($event); handlePair()"
    />
    <el-input
      :model-value="textB"
      :type="inputType"
      size="small"
      class="value-input value-input-pair"
      placeholder="结束值"
      @update:model-value="textB = String($event); handlePair()"
    />
  </template>
  <el-select
    v-else-if="isList"
    :model-value="listValues"
    size="small"
    class="value-input"
    multiple
    filterable
    allow-create
    default-first-option
    no-data-text="输入后回车添加"
    placeholder="输入多个值"
    @update:model-value="listValues = ($event as string[]).map(String); handleList()"
  />
  <el-input
    v-else
    :model-value="text"
    :type="inputType"
    size="small"
    class="value-input"
    :placeholder="placeholder ?? '值'"
    @update:model-value="text = String($event); handleText()"
  />
</template>

<style scoped>
.value-input {
  min-width: 120px;
  flex: 1;
}

.value-input-pair {
  min-width: 90px;
}

.value-input-none {
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 24px;
}
</style>
