<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Lock, Setting } from '@element-plus/icons-vue'
import {
  filterTableSummaries,
  useSchemaStore,
  type TablePermission,
} from '@renderer/stores/schema-store'

interface Props {
  /** 当前选中的表（高亮用） */
  selected?: string | null
  /** 调试台当前身份的 role：GUEST / LOGIN / OWNER / ADMIN */
  role?: string
  /** 判断读权限的形态：单对象看 get，数组看 gets */
  readOperation?: 'get' | 'gets'
}

const props = withDefaults(defineProps<Props>(), {
  selected: null,
  role: 'GUEST',
  readOperation: 'get',
})

const emit = defineEmits<{
  (e: 'select', table: string): void
}>()

const schemaStore = useSchemaStore()
const router = useRouter()
const keyword = ref('')

onMounted(() => {
  if (!schemaStore.loaded && !schemaStore.loading) {
    void schemaStore.ensureLoaded()
  }
})

const filtered = computed(() => filterTableSummaries(schemaStore.tables, keyword.value))

const permissionOf = (table: string): TablePermission => schemaStore.permissionOf(table, props.role, props.readOperation)

const handleSelect = (table: string): void => {
  emit('select', table)
}

const goAccessPage = (): void => {
  void router.push('/access')
}

const retry = (): void => {
  void schemaStore.ensureLoaded()
}
</script>

<template>
  <aside class="table-catalog">
    <el-input v-model="keyword" placeholder="搜索表名" size="small" clearable class="catalog-search" />
    <div v-if="schemaStore.loading && !schemaStore.loaded" class="catalog-state">正在加载表清单…</div>
    <div v-else-if="schemaStore.loadError" class="catalog-state">
      <span class="catalog-error">{{ schemaStore.loadError }}</span>
      <el-button size="small" class="catalog-retry" @click="retry">重试</el-button>
    </div>
    <div v-else-if="filtered.length === 0" class="catalog-state">没有匹配的表</div>
    <ul v-else class="catalog-list">
      <li
        v-for="item in filtered"
        :key="item.name"
        class="catalog-item"
        :class="{ 'catalog-item-active': item.name === selected }"
        @click="handleSelect(item.name)"
      >
        <span class="catalog-name" :title="item.name">{{ item.name }}</span>
        <span class="catalog-count">{{ item.rowCount ?? '–' }}</span>
        <el-tooltip
          v-if="permissionOf(item.name) === 'denied'"
          content="当前身份无读权限"
          placement="top"
        >
          <el-icon class="catalog-mark catalog-mark-denied"><Lock /></el-icon>
        </el-tooltip>
        <el-tooltip
          v-else-if="permissionOf(item.name) === 'unconfigured'"
          content="未配置权限，点击前往权限页"
          placement="top"
        >
          <el-icon class="catalog-mark catalog-mark-unconfigured" @click.stop="goAccessPage">
            <Setting />
          </el-icon>
        </el-tooltip>
        <span v-else class="catalog-mark-placeholder" />
      </li>
    </ul>
  </aside>
</template>

<style scoped>
.table-catalog {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 0;
}

.catalog-search {
  flex: none;
}

.catalog-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 16px 8px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  text-align: center;
}

.catalog-error {
  word-break: break-all;
}

.catalog-list {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.catalog-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: 4px;
  font-size: 13px;
  line-height: 22px;
  cursor: pointer;
}

.catalog-item:hover {
  background: var(--el-fill-color-light);
}

.catalog-item-active {
  background: var(--el-color-primary-light-9);
}

.catalog-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.catalog-count {
  flex: none;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.catalog-mark {
  flex: none;
  font-size: 14px;
}

.catalog-mark-denied {
  color: var(--el-text-color-secondary);
}

.catalog-mark-unconfigured {
  color: var(--el-color-warning);
  cursor: pointer;
}

.catalog-mark-placeholder {
  flex: none;
  width: 14px;
}
</style>
