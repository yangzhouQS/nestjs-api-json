<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { ServerInfo } from '@shared/admin-protocol'
import { useServerStore } from '@renderer/stores/server-store'
import { useSettingsStore } from '@renderer/stores/settings-store'

const router = useRouter()
const serverStore = useServerStore()
const settingsStore = useSettingsStore()

const now = ref(Date.now())
const serverInfo = ref<ServerInfo | null>(null)
const infoError = ref('')
const actionError = ref('')
const starting = ref(false)
const stopping = ref(false)
const restarting = ref(false)
const flushing = ref(false)
const openingDocs = ref(false)
let uptimeTimer: ReturnType<typeof setInterval> | null = null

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

const failureMessage = computed(() => {
  if (serverStore.status.state !== 'error' && serverStore.status.state !== 'crashed') return ''
  return serverStore.status.lastError ?? '服务进入异常状态'
})

const pad = (value: number, width = 2): string => String(value).padStart(width, '0')

const uptimeText = computed(() => {
  const startedAt = serverStore.status.startedAt
  if (!startedAt || !serverStore.status.state || !serverStore.isRunning) return ''
  let seconds = Math.max(0, Math.floor((now.value - startedAt) / 1000))
  const hours = Math.floor(seconds / 3600)
  seconds -= hours * 3600
  const minutes = Math.floor(seconds / 60)
  seconds -= minutes * 60
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
})

const databaseText = computed(() => {
  if (!serverStore.isRunning) return '无'
  const info = serverInfo.value
  return info ? info.dbVersion : '获取中'
})

const prefixText = computed(() => settingsStore.settings.server.globalPrefix.trim() || '无')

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

const loadServerInfo = async (): Promise<void> => {
  if (!serverStore.isRunning) {
    serverInfo.value = null
    return
  }
  infoError.value = ''
  try {
    serverInfo.value = await window.apijson.admin.call('server.info')
  } catch (error) {
    serverInfo.value = null
    infoError.value = error instanceof Error ? error.message : String(error)
  }
}

watch(
  () => [serverStore.status.state, serverStore.status.startedAt] as const,
  ([state]) => {
    if (state === 'running') void loadServerInfo()
    if (state !== 'running') serverInfo.value = null
  },
  { immediate: true },
)

const handleStart = async (): Promise<void> => {
  if (starting.value) return
  starting.value = true
  actionError.value = ''
  try {
    await serverStore.start()
    ElMessage.success('服务已启动')
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : String(error)
  } finally {
    starting.value = false
  }
}

const handleStop = async (): Promise<void> => {
  if (stopping.value) return
  stopping.value = true
  actionError.value = ''
  try {
    await serverStore.stop()
    ElMessage.success('服务已停止')
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : String(error)
  } finally {
    stopping.value = false
  }
}

const handleRestart = async (): Promise<void> => {
  if (restarting.value) return
  restarting.value = true
  actionError.value = ''
  try {
    await serverStore.restart()
    ElMessage.success('服务已重启')
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : String(error)
  } finally {
    restarting.value = false
  }
}

const handleOpenSettings = (): void => {
  router.push('/settings')
}

const handleOpenSwagger = async (): Promise<void> => {
  const url = serverStore.baseUrl
  if (!url || openingDocs.value) return
  openingDocs.value = true
  actionError.value = ''
  try {
    await window.apijson.app.openExternal(`${url}/docs`)
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : String(error)
  } finally {
    openingDocs.value = false
  }
}

const handleFlushCache = async (): Promise<void> => {
  if (flushing.value) return
  try {
    await ElMessageBox.confirm('确定清空服务端缓存？', '清空缓存', {
      type: 'warning',
      confirmButtonText: '清空',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  flushing.value = true
  actionError.value = ''
  try {
    const result = await window.apijson.admin.call('cache.flush')
    ElMessage.success(`已清除 ${result.removed} 条缓存`)
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : String(error)
  } finally {
    flushing.value = false
  }
}

onMounted(() => {
  uptimeTimer = setInterval(() => {
    now.value = Date.now()
  }, 1000)
  if (!settingsStore.loaded) {
    void settingsStore.load().catch(() => undefined)
  }
})

onUnmounted(() => {
  if (uptimeTimer) clearInterval(uptimeTimer)
})
</script>

<template>
  <div class="page service-page">
    <el-card>
      <template #header>
        <div class="status-header">
          <span class="state-dot" :class="stateClass"></span>
          <span class="status-state">{{ serverStore.stateText }}</span>
          <span v-if="uptimeText" class="status-uptime">已运行 {{ uptimeText }}</span>
        </div>
      </template>
      <el-alert v-if="failureMessage" :title="failureMessage" type="error" show-icon :closable="false" class="block-alert" />
      <el-alert v-if="infoError" :title="infoError" type="warning" show-icon :closable="false" class="block-alert" />
      <el-alert v-if="actionError" :title="actionError" type="error" show-icon :closable="false" class="block-alert" />
      <el-descriptions :column="1" border>
        <el-descriptions-item label="接口地址">
          <div class="descriptions-inline">
            <span v-if="serverStore.apiBaseUrl" class="mono-text">{{ serverStore.apiBaseUrl }}</span>
            <span v-else>未运行</span>
            <el-button v-if="serverStore.apiBaseUrl" size="small" @click="handleCopy">复制</el-button>
          </div>
        </el-descriptions-item>
        <el-descriptions-item label="数据源">
          {{ serverStore.status.dbSummary ?? '未运行' }}
        </el-descriptions-item>
        <el-descriptions-item label="数据库">
          {{ databaseText }}
        </el-descriptions-item>
        <el-descriptions-item label="全局前缀">
          {{ prefixText }}
        </el-descriptions-item>
      </el-descriptions>
      <div class="service-actions">
        <template v-if="serverStore.isRunning">
          <el-button type="danger" plain :loading="stopping" @click="handleStop">停止</el-button>
          <el-button :loading="restarting" @click="handleRestart">重启</el-button>
        </template>
        <template v-else>
          <el-button
            type="primary"
            :loading="starting"
            :disabled="serverStore.status.state === 'starting' || serverStore.status.state === 'stopping'"
            @click="handleStart"
          >
            启动
          </el-button>
          <el-button
            v-if="serverStore.status.state === 'error' || serverStore.status.state === 'crashed'"
            @click="handleOpenSettings"
          >
            打开设置
          </el-button>
        </template>
        <el-button :disabled="!serverStore.isRunning" :loading="openingDocs" @click="handleOpenSwagger">
          打开 Swagger
        </el-button>
        <el-button :disabled="!serverStore.isRunning" :loading="flushing" @click="handleFlushCache">
          清空缓存
        </el-button>
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.status-header {
  display: flex;
  align-items: center;
  gap: 8px;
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

.status-state {
  font-weight: 600;
}

.status-uptime {
  color: var(--app-text-secondary);
}

.block-alert {
  margin-bottom: 12px;
}

.descriptions-inline {
  display: flex;
  align-items: center;
  gap: 8px;
}

.service-actions {
  display: flex;
  gap: 8px;
  margin-top: 16px;
  flex-wrap: wrap;
}
</style>
