<script setup lang="ts">
import { computed, ref } from 'vue'

interface Props {
  name: string
  value: unknown
  depth?: number
}

const props = withDefaults(defineProps<Props>(), { depth: 0 })

const isContainer = computed(() => props.value !== null && typeof props.value === 'object')
const isArray = computed(() => Array.isArray(props.value))
const expanded = ref(props.depth < 2)

const entries = computed<Array<{ key: string; value: unknown }>>(() => {
  if (isArray.value) {
    return (props.value as unknown[]).map((value, index) => ({ key: String(index), value }))
  }
  if (isContainer.value) {
    return Object.entries(props.value as Record<string, unknown>).map(([key, value]) => ({
      key,
      value,
    }))
  }
  return []
})

const childCount = computed(() => entries.value.length)
const openBracket = computed(() => (isArray.value ? '[' : '{'))
const closeBracket = computed(() => (isArray.value ? ']' : '}'))

const primitiveClass = computed(() => {
  const value = props.value
  if (value === null) return 'json-null'
  if (typeof value === 'boolean') return 'json-boolean'
  if (typeof value === 'number') return 'json-number'
  return 'json-string'
})

const primitiveText = computed(() => {
  const value = props.value
  if (typeof value === 'string') return JSON.stringify(value)
  return String(value)
})
</script>

<template>
  <div v-if="!isContainer" class="json-node json-primitive">
    <span v-if="name" class="json-key">{{ name }}:</span>
    <span :class="primitiveClass">{{ primitiveText }}</span>
  </div>
  <div v-else class="json-node json-container">
    <button type="button" class="json-toggle" @click="expanded = !expanded">
      <span class="json-caret">{{ expanded ? '▾' : '▸' }}</span>
      <span v-if="name" class="json-key">{{ name }}:</span>
      <span class="json-bracket">{{ openBracket }}</span>
      <span class="json-count">{{ childCount }}</span>
      <span v-if="!expanded" class="json-bracket">{{ closeBracket }}</span>
    </button>
    <div v-if="expanded" class="json-children">
      <JsonTree
        v-for="entry in entries"
        :key="entry.key"
        :name="entry.key"
        :value="entry.value"
        :depth="depth + 1"
      />
    </div>
    <div v-if="expanded" class="json-close-line">
      <span class="json-bracket">{{ closeBracket }}</span>
    </div>
  </div>
</template>

<style scoped>
.json-node {
  font-size: 13px;
  line-height: 1.7;
  word-break: break-all;
}

.json-toggle {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  border: none;
  background: none;
  padding: 0;
  color: var(--app-text);
  font: inherit;
  cursor: pointer;
  text-align: left;
}

.json-toggle:hover {
  color: var(--el-color-primary);
}

.json-caret {
  color: var(--app-text-secondary);
  width: 12px;
  flex: 0 0 auto;
  font-size: 11px;
}

.json-key {
  color: var(--el-color-primary);
}

.json-bracket {
  color: var(--app-text-secondary);
}

.json-count {
  color: var(--app-text-secondary);
  font-size: 12px;
  margin: 0 2px;
}

.json-children {
  padding-left: 20px;
  border-left: 1px dashed var(--app-border);
  margin-left: 6px;
}

.json-close-line {
  padding-left: 20px;
  color: var(--app-text-secondary);
}

.json-null {
  color: var(--app-text-secondary);
}

.json-boolean {
  color: #b45ea8;
}

.json-number {
  color: #b25f00;
}

.json-string {
  color: #0a7d2f;
}

html.dark .json-boolean {
  color: #d18bd0;
}

html.dark .json-number {
  color: #d19a66;
}

html.dark .json-string {
  color: #98c379;
}
</style>
