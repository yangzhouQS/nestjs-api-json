<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Fold, Expand } from '@element-plus/icons-vue'
import ServerNotRunningBanner from '@renderer/components/server-not-running-banner.vue'
import EndpointPicker from '@renderer/components/console/endpoint-picker.vue'
import IdentityPicker from '@renderer/components/console/identity-picker.vue'
import RequestEditor from '@renderer/components/console/request-editor.vue'
import ResponseViewer from '@renderer/components/console/response-viewer.vue'
import SqlList from '@renderer/components/console/sql-list.vue'
import HistoryList from '@renderer/components/console/history-list.vue'
import DeniedHint from '@renderer/components/console/denied-hint.vue'
import TableCatalog from '@renderer/components/console/builder/table-catalog.vue'
import BuilderPanel from '@renderer/components/console/builder/builder-panel.vue'
import { useServerStore } from '@renderer/stores/server-store'
import { useBuilderStore } from '@renderer/stores/builder-store'
import {
  CONSOLE_EXAMPLES,
  useConsoleStore,
  type ConsoleEndpoint,
  type ConsoleHistoryItem,
  type ConsoleIdentity,
} from '@renderer/stores/console-store'

const serverStore = useServerStore()
const consoleStore = useConsoleStore()
const builderStore = useBuilderStore()

// ---------- 三栏布局：表目录可折叠，窗口宽度小于 1200 像素时默认折叠（设计方案 5.1） ----------
const catalogCollapsed = ref(window.innerWidth < 1200)

const handleResize = (): void => {
  if (window.innerWidth < 1200) {
    catalogCollapsed.value = true
  }
}

// ---------- 标签页：请求能被识别时默认显示构建器（设计方案 5.1、10.3） ----------
const activeTab = ref<'build' | 'json'>(builderStore.parseInvalid ? 'json' : 'build')

watch(
  () => builderStore.parseInvalid,
  (invalid) => {
    if (invalid) {
      activeTab.value = 'json'
    }
  },
)

const handleTabChange = (tab: string | number): void => {
  activeTab.value = tab === 'json' ? 'json' : 'build'
  if (tab === 'json') {
    builderStore.markJsonViewed()
  }
}

const jsonTabLabel = computed(() => (builderStore.jsonDirty ? '请求体（JSON） ●' : '请求体（JSON）'))

// ---------- 端点与身份 ----------
const endpointModel = computed<ConsoleEndpoint>({
  get: () => consoleStore.endpoint,
  set: (value) => {
    consoleStore.setEndpoint(value)
    builderStore.conformToEndpoint()
  },
})

const identityModel = computed<ConsoleIdentity>({
  get: () => consoleStore.identity,
  set: (value) => consoleStore.setIdentity(value),
})

// ---------- 表目录选表：已有主表且有内容时先确认（设计方案 5.2） ----------
const handleCatalogSelect = (table: string): void => {
  const root = builderStore.model.root
  if (root?.table === table) {
    builderStore.setCurrentPath([table])
    return
  }
  const select = (): void => {
    builderStore.selectRootTable(table)
    activeTab.value = builderStore.parseInvalid ? 'json' : 'build'
  }
  const hasContent = (root?.conditions.length ?? 0) > 0 || (root?.relations.length ?? 0) > 0
  if (root && hasContent) {
    void ElMessageBox.confirm(
      '更换主表将清空当前节点的字段、条件、排序与关联。',
      `更换主表为 ${table}`,
      { confirmButtonText: '更换', cancelButtonText: '取消', type: 'warning' },
    )
      .then(select)
      .catch(() => undefined)
    return
  }
  select()
}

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

const handleGotoJson = (): void => {
  activeTab.value = 'json'
  builderStore.markJsonViewed()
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
  window.addEventListener('resize', handleResize)
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('resize', handleResize)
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
      <div class="catalog-column" :class="{ 'catalog-column-collapsed': catalogCollapsed }">
        <el-button
          class="catalog-toggle"
          :icon="catalogCollapsed ? Expand : Fold"
          size="small"
          text
          @click="catalogCollapsed = !catalogCollapsed"
        />
        <TableCatalog
          v-if="!catalogCollapsed"
          class="catalog-panel"
          :selected="builderStore.model.root?.table ?? null"
          :role="consoleStore.identity.role"
          @select="handleCatalogSelect"
        />
      </div>
      <el-card class="console-card console-middle">
        <div class="builder-tabs">
          <button
            class="builder-tab"
            :class="{ 'builder-tab-active': activeTab === 'build' }"
            @click="handleTabChange('build')"
          >
            构建器
          </button>
          <button
            class="builder-tab"
            :class="{ 'builder-tab-active': activeTab === 'json' }"
            @click="handleTabChange('json')"
          >
            {{ jsonTabLabel }}
          </button>
        </div>
        <div v-show="activeTab === 'build'" class="builder-area">
          <BuilderPanel @goto-json="handleGotoJson" />
        </div>
        <div class="request-editor-area" :class="{ 'request-editor-area-compact': activeTab === 'build' }">
          <div class="editor-pane-title">请求体（JSON）</div>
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
  grid-template-columns: auto minmax(360px, 2fr) minmax(360px, 2fr);
  gap: var(--app-spacing);
  align-items: stretch;
}

.catalog-column {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  width: 208px;
  min-height: 480px;
}

.catalog-column-collapsed {
  width: 40px;
  align-items: center;
}

.catalog-toggle {
  flex: none;
}

.catalog-panel {
  flex: 1;
  min-height: 0;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  padding: 8px;
}

.builder-tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.builder-tab {
  border: none;
  background: none;
  padding: 6px 12px;
  font-size: 13px;
  color: var(--el-text-color-regular);
  cursor: pointer;
  border-bottom: 2px solid transparent;
}

.builder-tab:hover {
  color: var(--el-color-primary);
}

.builder-tab-active {
  color: var(--el-color-primary);
  font-weight: 600;
  border-bottom-color: var(--el-color-primary);
}

.builder-area {
  margin-bottom: 12px;
}

.request-editor-area {
  height: 380px;
}

.request-editor-area-compact {
  height: 220px;
}

.editor-pane-title {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-bottom: 4px;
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


