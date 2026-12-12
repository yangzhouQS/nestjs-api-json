<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { useServerStore } from '@renderer/stores/server-store'

const serverStore = useServerStore()
const version = ref('')

const stateClass = computed(() => {
  switch (serverStore.status.state) {
    case 'running':
      return 'state-running'
    case 'starting':
    case 'stopping':
      return 'state-pending'
    case 'error':
    case 'crashed':
      return 'state-error'
    default:
      return 'state-stopped'
  }
})

const copyText = async (text: string): Promise<boolean> => {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  }
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  const copied = document.execCommand('copy')
  area.remove()
  return copied
}

const handleCopy = async (): Promise<void> => {
  const url = serverStore.apiBaseUrl
  if (!url) return
  const copied = await copyText(url)
  if (copied) {
    ElMessage.success('已复制接口地址')
  } else {
    ElMessage.error('复制失败')
  }
}

onMounted(() => {
  window.apijson.app
    .getInfo()
    .then((info) => {
      version.value = info.version
    })
    .catch(() => undefined)
})
</script>

<template>
  <header class="top-bar">
    <div class="top-bar-side top-bar-left">
      <span class="state-dot" :class="stateClass"></span>
      <span class="state-text">{{ serverStore.stateText }}</span>
    </div>
    <div v-if="serverStore.apiBaseUrl" class="top-bar-center">
      <span class="base-url mono-text">{{ serverStore.apiBaseUrl }}</span>
      <el-button size="small" @click="handleCopy">复制</el-button>
    </div>
    <div class="top-bar-side top-bar-right">
      <span class="app-title">APIJSON 桌面版</span>
      <span v-if="version" class="app-version">v{{ version }}</span>
    </div>
  </header>
</template>

<style scoped>
.top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  height: var(--app-top-bar-height);
  flex: 0 0 auto;
  padding: 0 var(--app-spacing);
  border-bottom: 1px solid var(--app-border);
  background-color: var(--app-panel-bg);
}

.top-bar-side {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.top-bar-left {
  flex: 0 0 auto;
}

.top-bar-right {
  flex: 0 0 auto;
  color: var(--app-text-secondary);
}

.top-bar-center {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
}

.state-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex: 0 0 auto;
}

.state-running {
  background-color: #67c23a;
}

.state-pending {
  background-color: #e6a23c;
}

.state-error {
  background-color: #f56c6c;
}

.state-stopped {
  background-color: #909399;
}

.state-text {
  font-weight: 600;
}

.base-url {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--app-text-secondary);
}

.app-title {
  font-weight: 600;
  color: var(--app-text);
}

.app-version {
  color: var(--app-text-secondary);
}
</style>
