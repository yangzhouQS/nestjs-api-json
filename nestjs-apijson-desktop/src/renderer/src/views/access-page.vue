<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import ServerNotRunningBanner from '@renderer/components/server-not-running-banner.vue'
import RoleCell from '@renderer/components/access/role-cell.vue'
import FakeDeleteEditor from '@renderer/components/access/fake-delete-editor.vue'
import { useServerStore } from '@renderer/stores/server-store'
import { useAccessStore } from '@renderer/stores/access-store'
import { ACCESS_OPERATIONS, ACCESS_PRESETS, type AccessPresetId } from '@renderer/services/access-summary'

const serverStore = useServerStore()
const accessStore = useAccessStore()

const selectedNames = ref<string[]>([])
const confirming = ref(false)

watch(
  () => serverStore.isRunning,
  (running) => {
    if (running && !accessStore.loaded && !accessStore.loading) {
      void accessStore.load().catch(() => undefined)
    }
  },
  { immediate: true },
)

const handleSelectionChange = (selection: Array<{ name: string }>): void => {
  selectedNames.value = selection.map((row) => row.name)
}

const handleApplyPreset = (preset: AccessPresetId): void => {
  if (selectedNames.value.length > 0) {
    accessStore.applyPreset(preset, selectedNames.value)
    return
  }
  if (confirming.value) return
  confirming.value = true
  ElMessageBox.confirm('未勾选任何行，预设将应用到全部已配置的表。', '应用到全部行', {
    type: 'warning',
    confirmButtonText: '应用到全部',
    cancelButtonText: '取消',
  })
    .then(() => {
      accessStore.applyPreset(preset)
    })
    .catch(() => undefined)
    .finally(() => {
      confirming.value = false
    })
}

const handleSave = (): void => {
  if (!accessStore.dirty || accessStore.saving || !serverStore.isRunning) return
  void accessStore
    .save()
    .then((ok) => {
      if (ok) ElMessage.success('已生效')
    })
    .catch(() => undefined)
}

const handleResetDefaults = (): void => {
  if (accessStore.resetting) return
  ElMessageBox.confirm('恢复默认配置会覆盖当前全部权限修改，且不可撤销。', '恢复默认配置', {
    type: 'warning',
    confirmButtonText: '恢复默认',
    cancelButtonText: '取消',
  })
    .then(() => accessStore.resetDefaults())
    .then((ok) => {
      if (ok) ElMessage.success('已恢复默认配置')
    })
    .catch(() => undefined)
}

const handleInitSchema = (): void => {
  if (accessStore.initializing) return
  void accessStore
    .initSchema()
    .then((ok) => {
      if (ok) ElMessage.success('权限表已初始化')
    })
    .catch(() => undefined)
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (event.ctrlKey && event.key.toLowerCase() === 's') {
    event.preventDefault()
    handleSave()
  }
}

onBeforeRouteLeave(() => {
  if (!accessStore.dirty) return true
  return ElMessageBox.confirm('有未保存的修改，离开页面将丢失这些修改。', '未保存的修改', {
    type: 'warning',
    confirmButtonText: '离开',
    cancelButtonText: '留下',
  })
    .then(() => true)
    .catch(() => false)
})

onMounted(() => {
  document.addEventListener('keydown', handleKeydown)
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <div class="page access-page">
    <ServerNotRunningBanner />
    <el-alert v-if="accessStore.accessTableMissing" type="warning" show-icon :closable="false">
      <template #title>
        <div class="alert-inline">
          <span>权限表不存在，无法读取配置</span>
          <el-button
            type="primary"
            size="small"
            :loading="accessStore.initializing"
            @click="handleInitSchema"
          >
            初始化权限表
          </el-button>
        </div>
      </template>
    </el-alert>
    <el-alert v-if="accessStore.loadError" :title="accessStore.loadError" type="error" show-icon :closable="false" />
    <el-alert v-if="accessStore.saveError" :title="accessStore.saveError" type="error" show-icon :closable="false" />
    <el-alert v-if="accessStore.resetError" :title="accessStore.resetError" type="error" show-icon :closable="false" />
    <el-alert
      v-if="accessStore.validationErrors.length > 0"
      type="error"
      show-icon
      title="保存前请修正以下问题"
      :closable="false"
    >
      <div class="validation-errors">
        <div v-for="item in accessStore.validationErrors" :key="item">{{ item }}</div>
      </div>
    </el-alert>
    <el-card shadow="never">
      <div class="access-toolbar">
        <div class="preset-group">
          <span class="toolbar-label">快速填充</span>
          <el-button
            v-for="preset in ACCESS_PRESETS"
            :key="preset.id"
            size="small"
            :disabled="!serverStore.isRunning || accessStore.rows.length === 0"
            @click="handleApplyPreset(preset.id)"
          >
            {{ preset.label }}
          </el-button>
        </div>
        <div class="toolbar-actions">
          <el-tag v-if="accessStore.dirty" type="warning" effect="plain">有未保存的修改</el-tag>
          <el-tag v-if="accessStore.removedNames.length > 0" type="danger" effect="plain">
            待删除 {{ accessStore.removedNames.length }} 条配置
          </el-tag>
          <el-button
            size="small"
            :disabled="!serverStore.isRunning || accessStore.resetting"
            @click="handleResetDefaults"
          >
            恢复默认配置
          </el-button>
          <el-button
            type="primary"
            size="small"
            class="save-button"
            :class="{ 'is-dirty': accessStore.dirty }"
            :disabled="!accessStore.dirty || accessStore.saving || !serverStore.isRunning"
            :loading="accessStore.saving"
            @click="handleSave"
          >
            保存<span class="save-shortcut">Ctrl+S</span>
          </el-button>
        </div>
      </div>
    </el-card>
    <el-card shadow="never">
      <template #header>
        <div class="table-card-header">
          <span>权限矩阵（{{ accessStore.rows.length }} 张表）</span>
          <span class="table-legend">全部 = 六个角色，登录+ = LOGIN 及以上，OA = OWNER 与 ADMIN，△ = 已修改</span>
        </div>
      </template>
      <el-table
        v-loading="accessStore.loading"
        class="access-table"
        :data="accessStore.rows"
        row-key="name"
        size="small"
        @selection-change="handleSelectionChange"
      >
        <el-table-column type="selection" width="40" />
        <el-table-column type="expand" width="40">
          <template #default="{ row }">
            <FakeDeleteEditor
              :fake-delete="row.fakeDelete"
              :disabled="!serverStore.isRunning"
              @update:fake-delete="(value) => accessStore.setFakeDelete(row.name, value)"
            />
          </template>
        </el-table-column>
        <el-table-column label="表" min-width="130">
          <template #default="{ row }">
            <span class="access-table-name mono-text">{{ row.name }}</span>
            <el-tag v-if="row.isNew" size="small" type="warning" class="row-flag">新增</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="别名" min-width="100">
          <template #default="{ row }">
            <el-input
              :model-value="row.alias"
              size="small"
              placeholder="可选"
              :disabled="!serverStore.isRunning"
              @update:model-value="(value: string) => accessStore.setAlias(row.name, value ?? '')"
            />
          </template>
        </el-table-column>
        <el-table-column
          v-for="operation in ACCESS_OPERATIONS"
          :key="operation"
          :label="operation.toUpperCase()"
          min-width="84"
          align="center"
        >
          <template #default="{ row }">
            <RoleCell
              :roles="row[operation]"
              :changed="accessStore.isCellChanged(row.name, operation)"
              :disabled="!serverStore.isRunning"
              @update:roles="(roles) => accessStore.setRoles(row.name, operation, roles)"
            />
          </template>
        </el-table-column>
        <el-table-column label="操作" width="70" align="center">
          <template #default="{ row }">
            <el-button
              size="small"
              link
              type="danger"
              :disabled="!serverStore.isRunning"
              @click="accessStore.removeRow(row.name)"
            >
              移除
            </el-button>
          </template>
        </el-table-column>
        <template #empty>
          <div class="access-empty">
            {{ accessStore.loading ? '配置加载中' : '没有已配置的表，可从下方未配置列表添加' }}
          </div>
        </template>
      </el-table>
    </el-card>
    <el-card v-if="accessStore.pendingUnconfiguredTables.length > 0" shadow="never">
      <template #header>
        未配置的表（{{ accessStore.pendingUnconfiguredTables.length }}）
      </template>
      <div class="unconfigured-list">
        <div
          v-for="tableName in accessStore.pendingUnconfiguredTables"
          :key="tableName"
          class="unconfigured-item"
        >
          <span class="mono-text">{{ tableName }}</span>
          <span class="unconfigured-hint">未配置的表默认拒绝所有访问</span>
          <el-button
            size="small"
            :disabled="!serverStore.isRunning"
            @click="accessStore.addRow(tableName)"
          >
            配置
          </el-button>
        </div>
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.access-page {
  max-width: none;
}

.alert-inline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
}

.validation-errors {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.access-toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

.preset-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.toolbar-label {
  color: var(--app-text-secondary);
  flex: 0 0 auto;
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  flex-wrap: wrap;
}

.save-button.is-dirty {
  box-shadow: 0 0 0 1px var(--el-color-primary-light-5);
}

.save-shortcut {
  margin-left: 6px;
  font-size: 11px;
  opacity: 0.75;
}

.table-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.table-legend {
  color: var(--app-text-secondary);
  font-size: 12px;
}

.access-table-name {
  font-weight: 600;
}

.row-flag {
  margin-left: 6px;
}

.access-empty {
  color: var(--app-text-secondary);
  padding: 16px 0;
}

.unconfigured-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.unconfigured-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 2px 0;
}

.unconfigured-hint {
  color: var(--app-text-secondary);
  font-size: 12px;
  margin-right: auto;
}
</style>
