import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { SERVER_STATE_TEXT, buildApiBaseUrl, type ServerStatus } from '@shared/server-status'

export const useServerStore = defineStore('serverStore', () => {
  const status = ref<ServerStatus>({ state: 'stopped' })
  let activeBinding: Promise<() => void> | null = null

  const isRunning = computed(() => status.value.state === 'running')
  const stateText = computed(() => SERVER_STATE_TEXT[status.value.state])
  const baseUrl = computed(() => status.value.baseUrl ?? '')
  const globalPrefix = computed(() => status.value.globalPrefix ?? '')
  /** 接口根地址：带全局前缀，调用接口、展示与复制都用它；Swagger 仍挂在来源根路径下 */
  const apiBaseUrl = computed(() => (baseUrl.value ? buildApiBaseUrl(baseUrl.value, globalPrefix.value) : ''))

  const bind = (): Promise<() => void> => {
    if (activeBinding) return activeBinding
    activeBinding = (async () => {
      status.value = await window.apijson.server.getStatus()
      const cancelSubscription = window.apijson.server.onStatus((next: ServerStatus) => {
        status.value = next
      })
      return () => {
        cancelSubscription()
        activeBinding = null
      }
    })()
    return activeBinding
  }

  const start = async (): Promise<ServerStatus> => {
    status.value = await window.apijson.server.start()
    return status.value
  }

  const stop = async (): Promise<ServerStatus> => {
    status.value = await window.apijson.server.stop()
    return status.value
  }

  const restart = async (): Promise<ServerStatus> => {
    status.value = await window.apijson.server.restart()
    return status.value
  }

  return {
    status,
    isRunning,
    stateText,
    baseUrl,
    globalPrefix,
    apiBaseUrl,
    bind,
    start,
    stop,
    restart,
  }
})
