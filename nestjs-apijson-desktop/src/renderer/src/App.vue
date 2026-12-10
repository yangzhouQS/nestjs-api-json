<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useServerStore } from '@renderer/stores/server-store'
import { useLogStore } from '@renderer/stores/log-store'
import { useSettingsStore } from '@renderer/stores/settings-store'
import TopBar from '@renderer/components/top-bar.vue'
import LogPanel from '@renderer/components/log-panel.vue'

const route = useRoute()
const serverStore = useServerStore()
const logStore = useLogStore()
const settingsStore = useSettingsStore()

const activePath = computed(() => route.path)

onMounted(() => {
  void serverStore.bind().catch(() => undefined)
  void logStore.bind().catch(() => undefined)
  void settingsStore
    .load()
    .then(() => settingsStore.applyTheme())
    .catch(() => undefined)
})

watch(
  () => settingsStore.theme,
  () => settingsStore.applyTheme(),
)
</script>

<template>
  <div class="app-shell">
    <TopBar />
    <div class="app-body">
      <aside class="app-nav">
        <el-menu :default-active="activePath" router>
          <el-menu-item index="/">
            <span>服务</span>
          </el-menu-item>
          <el-menu-item index="/console">
            <span>调试台</span>
          </el-menu-item>
          <el-menu-item index="/access">
            <span>权限</span>
          </el-menu-item>
          <el-menu-item index="/data">
            <span>数据</span>
          </el-menu-item>
          <el-menu-item index="/settings">
            <span>设置</span>
          </el-menu-item>
        </el-menu>
      </aside>
      <main class="app-content">
        <router-view />
      </main>
    </div>
    <LogPanel />
  </div>
</template>
