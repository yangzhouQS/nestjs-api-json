<script setup lang="ts">
/**
 * 构建器外壳：空状态与不可用状态的判断、分区布局（设计方案 5.3、4.6）。
 * 计数端点不返回数据，不显示字段与排序；写入端点显示写请求表单。
 */
import { computed } from 'vue'
import { useBuilderStore } from '@renderer/stores/builder-store'
import { useConsoleStore } from '@renderer/stores/console-store'
import NodePath from './node-path.vue'
import NodeHeader from './node-header.vue'
import FieldPicker from './field-picker.vue'
import ConditionBuilder from './condition-builder.vue'
import OrderEditor from './order-editor.vue'
import PagingEditor from './paging-editor.vue'
import RelationEditor from './relation-editor.vue'
import WriteForm from './write-form.vue'
import ExtrasBanner from './extras-banner.vue'

const emit = defineEmits<{
  (e: 'goto-json'): void
}>()

const builderStore = useBuilderStore()
const consoleStore = useConsoleStore()

const node = computed(() => builderStore.currentNode)
const endpoint = computed(() => consoleStore.endpoint)

const showFields = computed(() => {
  if (!node.value) return false
  if (endpoint.value === 'get' || endpoint.value === 'gets') return true
  return false
})

const showOrder = computed(() => endpoint.value === 'get' || endpoint.value === 'gets')
const showPaging = computed(() => endpoint.value === 'gets' || endpoint.value === 'heads')
const showRelations = computed(
  () => ['get', 'gets', 'head', 'heads'].includes(endpoint.value) && builderStore.activePath.length === 1,
)
const showWriteForm = computed(() => ['post', 'put', 'delete'].includes(endpoint.value))

const nodeChildOnly = computed(() => builderStore.activePath.length > 1)

const reason = computed(() => builderStore.builderUnavailableReason)
</script>

<template>
  <div class="builder-panel">
    <template v-if="reason">
      <div class="builder-state">
        <span>{{ reason }}</span>
      </div>
    </template>
    <template v-else-if="node">
      <NodePath />
      <NodeHeader :path="builderStore.activePath" :table="node.table" :shape="node.shape" />
      <WriteForm
        v-if="showWriteForm"
        :path="builderStore.activePath"
        :table="node.table"
        :endpoint="endpoint as 'post' | 'put' | 'delete'"
      />
      <template v-else>
        <div v-if="showFields" class="builder-section">
          <div class="builder-section-title">字段</div>
          <FieldPicker :path="builderStore.activePath" :table="node.table" :with-join-fields="true" />
        </div>
        <div class="builder-section">
          <div class="builder-section-title">条件</div>
          <ConditionBuilder :path="builderStore.activePath" :table="node.table" />
        </div>
        <div v-if="showOrder" class="builder-section">
          <div class="builder-section-title">排序</div>
          <OrderEditor :path="builderStore.activePath" :table="node.table" />
        </div>
        <div v-if="showPaging" class="builder-section">
          <div class="builder-section-title">分页</div>
          <PagingEditor :path="node.table" :table="node.table" :child-only="nodeChildOnly" />
        </div>
        <div v-if="showRelations" class="builder-section">
          <div class="builder-section-title">关联</div>
          <RelationEditor :path="builderStore.activePath" :table="node.table" />
        </div>
      </template>
      <ExtrasBanner :path="builderStore.activePath" @goto-json="emit('goto-json')" />
    </template>
  </div>
</template>

<style scoped>
.builder-panel {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.builder-state {
  padding: 32px 16px;
  text-align: center;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

.builder-section {
  margin-bottom: 14px;
}

.builder-section-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 8px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
</style>
