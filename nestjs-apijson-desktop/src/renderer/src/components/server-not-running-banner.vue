<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useServerStore } from '@renderer/stores/server-store'

const serverStore = useServerStore()
const starting = ref(false)
const startError = ref('')

const visible = computed(() => serverStore.status.state !== 'running')
const startDisabled = computed(() =>
  ['starting', 'stopping', 'running'].includes(serverStore.status.state),
)

const handleStart = async (): Promise<void> => {
  if (starting.value || startDisabled.value) return
  starting.value = true
  startError.value = ''
  try {
    await serverStore.start()
  } catch (error) {
    startError.value = error instanceof Error ? error.message : String(error)
  } finally {
    starting.value = false
  }
}

onMounted(() => {
  void serverStore.bind().catch(() => undefined)
})
</script>

<template>
  <div v-if="visible" class="server-banner">
    <el-alert type="warning" show-icon :closable="false">
      <template #title>
        <div class="server-banner-main">
          <span>服务未运行</span>
          <el-button
            type="primary"
            size="small"
            :loading="starting"
            :disabled="startDisabled"
            @click="handleStart"
          >
            启动服务
          </el-button>
        </div>
      </template>
    </el-alert>
    <el-alert
      v-if="startError"
      :title="startError"
      type="error"
      show-icon
      :closable="false"
    />
  </div>
</template>

<style scoped>
.server-banner {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.server-banner-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
}
</style>
