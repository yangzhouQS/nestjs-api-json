<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { ElMessage } from 'element-plus'
import ServerNotRunningBanner from '@renderer/components/server-not-running-banner.vue'
import EndpointPicker from '@renderer/components/console/endpoint-picker.vue'
import IdentityPicker from '@renderer/components/console/identity-picker.vue'
import RequestEditor from '@renderer/components/console/request-editor.vue'
import ResponseViewer from '@renderer/components/console/response-viewer.vue'
import SqlList from '@renderer/components/console/sql-list.vue'
import HistoryList from '@renderer/components/console/history-list.vue'
import DeniedHint from '@renderer/components/console/denied-hint.vue'
import { useServerStore } from '@renderer/stores/server-store'
import {
  CONSOLE_EXAMPLES,
  useConsoleStore,
  type ConsoleEndpoint,
  type ConsoleHistoryItem,
  type ConsoleIdentity,
} from '@renderer/stores/console-store'

const serverStore = useServerStore()
const consoleStore = useConsoleStore()

const endpointModel = computed<ConsoleEndpoint>({
  get: () => consoleStore.endpoint,
  set: (value) => consoleStore.setEndpoint(value),
})

const identityModel = computed<ConsoleIdentity>({
  get: () => consoleStore.identity,
  set: (value) => consoleStore.setIdentity(value),
})

const requestId = computed(() => consoleStore.response?.requestId ?? '')
const deniedCode = computed(() => consoleStore.response?.code ?? 0)
const deniedMsg = computed(() => consoleStore.response?.msg ?? '')

const handleSend = (): void => {
  void consoleStore.send()
}

const handleFormat = (): void => {
  if (!consoleStore.formatBody()) {
    ElMessage.error('请求体不是合法的 JSON，无法格式化')
  }
}

const handleApplyExample = (name: string | number | object): void => {
  consoleStore.applyExample(String(name))
}

const handleRestore = (item: ConsoleHistoryItem): void => {
  consoleStore.restoreHistory(item)
}

const handleClearHistory = (): void => {
  consoleStore.clearHistory()
}

const handleResendAsOwner = (): void => {
  void consoleStore.resendAsOwner()
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (event.ctrlKey && event.key === 'Enter') {
    event.preventDefault()
    if (!consoleStore.sendDisabled) {
      handleSend()
    }
    return
  }
  if (event.shiftKey && event.altKey && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    handleFormat()
  }
}

onMounted(() => {
  document.addEventListener('keydown', handleKeydown)
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <div class="page console-page">
    <ServerNotRunningBanner />
    <el-alert
      v-if="consoleStore.sendError"
      :title="consoleStore.sendError"
      type="error"
      show-icon
      :closable="false"
    />
    <el-card class="console-card">
      <div class="console-toolbar">
        <div class="toolbar-group">
          <span class="toolbar-label">端点</span>
          <EndpointPicker v-model="endpointModel" />
        </div>
        <div class="toolbar-group">
          <span class="toolbar-label">身份</span>
          <IdentityPicker v-model="identityModel" />
        </div>
        <el-button
          type="primary"
          class="send-button"
          :loading="consoleStore.sending"
          :disabled="consoleStore.sendDisabled"
          @click="handleSend"
        >
          发送 Ctrl+Enter
        </el-button>
      </div>
      <div v-if="!consoleStore.isBodyValid" class="body-invalid-tip">
        请求体不是合法的 JSON，请修正后再发送
      </div>
    </el-card>
    <div class="console-columns">
      <el-card class="console-card console-left">
        <template #header>请求体（JSON）</template>
        <div class="request-editor-area">
          <RequestEditor v-model="consoleStore.bodyText" v-model:valid="consoleStore.bodyValid" />
        </div>
        <div class="editor-actions">
          <el-button size="small" @click="handleFormat">格式化</el-button>
          <el-dropdown trigger="click" @command="handleApplyExample">
            <el-button size="small">
              示例请求<span class="example-caret">▾</span>
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item
                  v-for="example in CONSOLE_EXAMPLES"
                  :key="example.name"
                  :command="example.name"
                >
                  {{ example.name }}
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </el-card>
      <el-card class="console-card console-right">
        <template #header>响应</template>
        <DeniedHint
          v-if="consoleStore.isDenied"
          :code="deniedCode"
          :msg="deniedMsg"
          @resend-as-owner="handleResendAsOwner"
        />
        <ResponseViewer :response="consoleStore.response" :sending="consoleStore.sending" />
        <SqlList :request-id="requestId" />
      </el-card>
    </div>
    <el-card class="console-card">
      <template #header>历史</template>
      <HistoryList :history="consoleStore.history" @restore="handleRestore" @clear="handleClearHistory" />
    </el-card>
  </div>
</template>

<style scoped>
.console-page {
  max-width: none;
}

.console-toolbar {
  display: flex;
  align-items: center;
  gap: 24px;
  flex-wrap: wrap;
}

.toolbar-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.toolbar-label {
  color: var(--app-text-secondary);
  flex: 0 0 auto;
}

.send-button {
  margin-left: auto;
}

.body-invalid-tip {
  margin-top: 8px;
  color: var(--el-color-danger);
  font-size: 12px;
}

.console-columns {
  display: grid;
  grid-template-columns: minmax(340px, 2fr) minmax(420px, 3fr);
  gap: var(--app-spacing);
  align-items: stretch;
}

.request-editor-area {
  height: 380px;
}

.editor-actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

.example-caret {
  margin-left: 4px;
  font-size: 11px;
}
</style>
