<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ServerNotRunningBanner from '@renderer/components/server-not-running-banner.vue'
import StructureView from '@renderer/components/data/structure-view.vue'
import DataGrid from '@renderer/components/data/data-grid.vue'
import { useServerStore } from '@renderer/stores/server-store'
import { useDataStore } from '@renderer/stores/data-store'

const serverStore = useServerStore()
const dataStore = useDataStore()

const activeTab = ref<string | number>('data')

watch(
  () => serverStore.isRunning,
  (running) => {
    if (running && !dataStore.tablesLoaded && !dataStore.tablesLoading) {
      void dataStore.loadTables().catch(() => undefined)
    }
  },
  { immediate: true },
)

const dataColumns = computed(() => {
  const names: string[] = []
  for (const column of dataStore.schema?.columns ?? []) {
    if (!names.includes(column.name)) names.push(column.name)
  }
  for (const row of dataStore.rows) {
    for (const key of Object.keys(row)) {
      if (!names.includes(key)) names.push(key)
    }
  }
  return names
})

const handleSelect = (name: string): void => {
  dataStore.selectTable(name)
}

const handlePageChange = (page: number): void => {
  dataStore.setPage(page)
}

const handlePageSizeChange = (size: number): void => {
  dataStore.setPageSize(size)
}
</script>

<template>
  <div class="page data-page">
    <ServerNotRunningBanner />
    <el-alert v-if="dataStore.tablesError" :title="dataStore.tablesError" type="error" show-icon :closable="false" />
    <div class="data-layout">
      <el-card shadow="never" class="data-tables-card">
        <template #header>
          <span>表（{{ dataStore.tables.length }}）</span>
        </template>
        <div v-loading="dataStore.tablesLoading" class="table-list">
          <button
            v-for="item in dataStore.tables"
            :key="item.name"
            type="button"
            class="table-item"
            :class="{ 'is-active': item.name === dataStore.selectedTable }"
            :disabled="!serverStore.isRunning"
            @click="handleSelect(item.name)"
          >
            <span class="table-item-name mono-text">{{ item.name }}</span>
            <span class="table-item-rows">{{ item.rowCount === null ? '…' : `${item.rowCount} 行` }}</span>
          </button>
          <div v-if="!dataStore.tablesLoading && dataStore.tables.length === 0" class="table-list-empty">
            {{ dataStore.tablesError ? '表列表加载失败' : '数据库里还没有表' }}
          </div>
        </div>
      </el-card>
      <el-card shadow="never" class="data-detail-card">
        <template #header>
          <div class="data-detail-header">
            <span class="mono-text">{{ dataStore.selectedTable ?? '未选择表' }}</span>
            <span v-if="dataStore.selectedTable" class="data-detail-rows">
              {{ dataStore.selectedRowCount === null ? '行数未知' : `共 ${dataStore.selectedRowCount} 行` }}
            </span>
          </div>
        </template>
        <div v-if="dataStore.selectedTable" class="data-detail-body">
          <el-tabs v-model="activeTab" class="data-tabs">
            <el-tab-pane label="结构" name="structure">
              <StructureView
                :schema="dataStore.schema"
                :loading="dataStore.schemaLoading"
                :error="dataStore.schemaError"
              />
            </el-tab-pane>
            <el-tab-pane label="数据" name="data">
              <DataGrid
                :rows="dataStore.rows"
                :columns="dataColumns"
                :total="dataStore.total"
                :page="dataStore.page"
                :page-size="dataStore.pageSize"
                :loading="dataStore.dataLoading"
                :error="dataStore.dataError"
                @update:page="handlePageChange"
                @update:page-size="handlePageSizeChange"
              />
            </el-tab-pane>
          </el-tabs>
        </div>
        <div v-else class="data-guide">
          从左侧选择一张表，查看它的结构与数据
        </div>
      </el-card>
    </div>
  </div>
</template>

<style scoped>
.data-page {
  max-width: none;
}

.data-layout {
  display: grid;
  grid-template-columns: 260px minmax(0, 1fr);
  gap: var(--app-spacing);
  align-items: stretch;
}

.table-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 560px;
  overflow-y: auto;
  min-height: 120px;
}

.table-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--app-text);
  cursor: pointer;
  font-size: 14px;
  text-align: left;
  width: 100%;
}

.table-item:hover {
  background-color: var(--el-fill-color-light);
}

.table-item.is-active {
  background-color: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
  font-weight: 600;
}

.table-item-rows {
  color: var(--app-text-secondary);
  font-size: 12px;
  flex: 0 0 auto;
}

.table-list-empty {
  color: var(--app-text-secondary);
  padding: 16px 0;
  text-align: center;
  font-size: 12px;
}

.data-detail-header {
  display: flex;
  align-items: center;
  gap: 12px;
}

.data-detail-rows {
  color: var(--app-text-secondary);
  font-size: 12px;
}

.data-tabs {
  min-height: 200px;
}

.data-guide {
  color: var(--app-text-secondary);
  padding: 48px 0;
  text-align: center;
}
</style>
