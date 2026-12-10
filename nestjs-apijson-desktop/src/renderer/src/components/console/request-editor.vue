<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { basicSetup, EditorView } from 'codemirror'
import { json } from '@codemirror/lang-json'
import { linter, lintGutter } from '@codemirror/lint'

interface Props {
  modelValue: string
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'update:valid', value: boolean): void
}>()

const hostRef = ref<HTMLElement | null>(null)
let view: EditorView | null = null

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '13px',
    backgroundColor: 'var(--app-panel-bg)',
    color: 'var(--app-text)',
  },
  '.cm-scroller': {
    fontFamily: 'Consolas, "Courier New", monospace',
    overflow: 'auto',
  },
  '.cm-content': {
    caretColor: 'var(--app-text)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--app-panel-bg)',
    color: 'var(--app-text-secondary)',
    borderColor: 'var(--app-border)',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--el-fill-color-light)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--el-fill-color-light)',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--app-text)',
  },
  '.cm-selectionBackground': {
    backgroundColor: 'var(--el-fill-color)',
  },
})

const parseErrorPosition = (message: string): number | null => {
  const match = /position\s+(\d+)/i.exec(message)
  return match ? Number(match[1]) : null
}

const emitValidity = (text: string): void => {
  let valid = true
  try {
    JSON.parse(text)
  } catch {
    valid = false
  }
  emit('update:valid', valid)
}

const jsonLinter = linter(
  (editorView) => {
    const doc = editorView.state.doc
    const text = doc.toString()
    try {
      JSON.parse(text)
      return []
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const position = parseErrorPosition(message)
      const from = position === null ? 0 : Math.min(position, doc.length)
      const to = Math.min(from + 1, doc.length)
      return [{ from, to, message, severity: 'error' }]
    }
  },
  { delay: 150 },
)

const updateListener = EditorView.updateListener.of((update) => {
  if (!update.docChanged) return
  const text = update.state.doc.toString()
  emit('update:modelValue', text)
  emitValidity(text)
})

onMounted(() => {
  const host = hostRef.value
  if (!host) return
  view = new EditorView({
    doc: props.modelValue,
    extensions: [
      basicSetup,
      json(),
      lintGutter(),
      jsonLinter,
      updateListener,
      editorTheme,
      EditorView.lineWrapping,
    ],
    parent: host,
  })
  emitValidity(props.modelValue)
})

onBeforeUnmount(() => {
  view?.destroy()
  view = null
})

watch(
  () => props.modelValue,
  (value) => {
    if (!view) return
    if (value === view.state.doc.toString()) return
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
    })
  },
)
</script>

<template>
  <div ref="hostRef" class="json-editor"></div>
</template>

<style scoped>
.json-editor {
  height: 100%;
  border: 1px solid var(--app-border);
  border-radius: 4px;
  overflow: hidden;
}
</style>

<style>
.json-editor .cm-editor {
  height: 100%;
}

.json-editor .cm-editor.cm-focused {
  outline: none;
}

html.dark .json-editor .cm-keyword,
html.dark .json-editor .cm-atom {
  color: #c678dd;
}

html.dark .json-editor .cm-string {
  color: #98c379;
}

html.dark .json-editor .cm-number {
  color: #d19a66;
}

html.dark .json-editor .cm-property {
  color: #61afef;
}
</style>
