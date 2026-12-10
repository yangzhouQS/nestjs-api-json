<script setup lang="ts">
import { computed } from 'vue'
import type { TableSchema } from '@shared/admin-protocol'

interface Props {
  schema: TableSchema | null
  loading?: boolean
  error?: string
}

const props = withDefaults(defineProps<Props>(), { loading: false, error: '' })

const columns = computed(() => props.schema?.columns ?? [])
const indexes = computed(() => props.schema?.indexes ?? [])
</script>

<template>
  <div class="structure-view">
    <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" />
    <div v-if="!loading && !error && columns.length === 0" class="structure-empty">
      没有读取到列信息
    </div>
    <el-table v-else v-loading="loading" :data="columns" size="small" border>
      <el-table-column label="列名" min-width="150">
        <template #default="{ row }">
          <span class="mono-text">{{ row.name }}</span>
        </template>
      </el-table-column>
      <el-table-column label="类型" min-width="110">
        <template #default="{ row }">
          <span class="mono-text">{{ row.type }}</span>
        </template>
      </el-table-column>
      <el-table-column label="主键" width="70" align="center">
        <template #default="{ row }">
          <el-tag v-if="row.primaryKey" size="small" type="primary">主键</el-tag>
          <span v-else class="structure-no">否</span>
        </template>
      </el-table-column>
      <el-table-column label="自增" width="60" align="center">
        <template #default="{ row }">
          <span :class="row.autoIncrement ? 'structure-yes' : 'structure-no'">
            {{ row.autoIncrement ? '是' : '否' }}
          </span>
        </template>
      </el-table-column>
      <el-table-column label="可空" width="60" align="center">
        <template #default="{ row }">
          <span :class="row.nullable ? 'structure-yes' : 'structure-no'">
            {{ row.nullable ? '是' : '否' }}
          </span>
        </template>
      </el-table-column>
    </el-table>
    <div class="structure-indexes">
      <span class="structure-index-title">索引（{{ indexes.length }}）</span>
      <el-table v-if="indexes.length > 0" :data="indexes" size="small" border>
        <el-table-column label="名称" min-width="140">
          <template #default="{ row }">
            <span class="mono-text">{{ row.name }}</span>
          </template>
        </el-table-column>
        <el-table-column label="列" min-width="180">
          <template #default="{ row }">
            <span class="mono-text">{{ row.columns.join(', ') }}</span>
          </template>
        </el-table-column>
        <el-table-column label="唯一" width="60" align="center">
          <template #default="{ row }">
            <span :class="row.unique ? 'structure-yes' : 'structure-no'">
              {{ row.unique ? '是' : '否' }}
            </span>
          </template>
        </el-table-column>
      </el-table>
      <div v-else class="structure-index-empty">该表没有索引</div>
    </div>
  </div>
</template>

<style scoped>
.structure-view {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.structure-empty,
.structure-index-empty {
  color: var(--app-text-secondary);
  padding: 12px 0;
  font-size: 12px;
}

.structure-yes {
  color: var(--el-color-success);
}

.structure-no {
  color: var(--app-text-secondary);
}

.structure-indexes {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.structure-index-title {
  font-weight: 600;
}
</style>
