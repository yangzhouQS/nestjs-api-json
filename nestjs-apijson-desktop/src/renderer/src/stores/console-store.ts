import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { useServerStore } from '@renderer/stores/server-store'
import {
  loadConsoleHistory,
  saveConsoleHistory,
  type ConsoleHistoryItem,
} from '@renderer/services/console-history'

export type { ConsoleHistoryItem } from '@renderer/services/console-history'
import { sendConsoleRequest, type ConsoleRequestResult } from '@renderer/services/console-request'

export type ConsoleEndpoint = 'get' | 'gets' | 'head' | 'heads' | 'post' | 'put' | 'delete' | 'crud'

export const CONSOLE_ENDPOINTS: ConsoleEndpoint[] = [
  'get',
  'gets',
  'head',
  'heads',
  'post',
  'put',
  'delete',
  'crud',
]

export const READ_CONSOLE_ENDPOINTS: ConsoleEndpoint[] = ['get', 'gets', 'head', 'heads']

export type ConsoleRole = 'GUEST' | 'LOGIN' | 'OWNER' | 'ADMIN'

export interface ConsoleIdentity {
  role: ConsoleRole
  userId: number
}

export interface ConsoleResponseSummary {
  httpStatus: number
  elapsedMs: number
  requestId: string
  code: number | null
  msg: string
  body: unknown
  bodyText: string
}

export interface ConsoleExample {
  name: string
  endpoint: ConsoleEndpoint
  identity: ConsoleIdentity
  bodyText: string
}

export const DEFAULT_CONSOLE_BODY = '{"User":{"id":1}}'

const guestIdentity = (): ConsoleIdentity => ({ role: 'GUEST', userId: 1 })

const ownerIdentity = (userId = 1): ConsoleIdentity => ({ role: 'OWNER', userId })

export const CONSOLE_EXAMPLES: ConsoleExample[] = [
  { name: '单表查询', endpoint: 'get', identity: guestIdentity(), bodyText: '{"User":{"id":1}}' },
  {
    name: '指定字段与排序',
    endpoint: 'gets',
    identity: ownerIdentity(),
    bodyText: '{"[]":{"User":{"id<=":4,"@column":"id,name","@order":"id-"}}}',
  },
  {
    name: '分页查询动态',
    endpoint: 'gets',
    identity: ownerIdentity(),
    bodyText: '{"[]":{"count":5,"page":0,"Moment":{"@column":"id,userId,content"}}}',
  },
  {
    name: '关联查询',
    endpoint: 'get',
    identity: ownerIdentity(),
    bodyText: '{"User":{"id":1,"Moment":{"userId@":"/User/id","count":2}}}',
  },
  { name: '统计数量', endpoint: 'head', identity: ownerIdentity(), bodyText: '{"[]":{"User":{}}}' },
  {
    name: '新增',
    endpoint: 'post',
    identity: ownerIdentity(),
    bodyText: '{"Moment":{"userId":1,"content":"桌面版调试台新增的动态"}}',
  },
  {
    name: '更新',
    endpoint: 'put',
    identity: ownerIdentity(),
    bodyText: '{"Moment":{"id":1,"content":"更新后的内容"}}',
  },
  { name: '删除', endpoint: 'delete', identity: ownerIdentity(), bodyText: '{"Comment":{"id":1}}' },
  { name: '游客被拒示例', endpoint: 'get', identity: guestIdentity(), bodyText: '{"Privacy":{"id":1}}' },
]

export function formatConsoleIdentity(identity: { role: string; userId: number }): string {
  return identity.role === 'GUEST' ? '游客' : `${identity.role} ${identity.userId}`
}

interface CachedToken {
  token: string
  expiresAt: number
}

const TOKEN_EXPIRY_MARGIN_MS = 30000

const extractCode = (body: unknown): number | null => {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null
  const code = (body as Record<string, unknown>).code
  return typeof code === 'number' ? code : null
}

const extractMsg = (body: unknown): string => {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return ''
  const msg = (body as Record<string, unknown>).msg
  return typeof msg === 'string' ? msg : ''
}

export const useConsoleStore = defineStore('consoleStore', () => {
  const serverStore = useServerStore()

  const endpoint = ref<ConsoleEndpoint>('get')
  const bodyText = ref(DEFAULT_CONSOLE_BODY)
  const bodyValid = ref(true)
  const identity = ref<ConsoleIdentity>(guestIdentity())
  const sending = ref(false)
  const sendError = ref('')
  const response = ref<ConsoleResponseSummary | null>(null)
  const history = ref<ConsoleHistoryItem[]>(loadConsoleHistory())
  const identityTouched = ref(false)
  const tokenCache = new Map<string, CachedToken>()

  const isBodyValid = computed(() => {
    try {
      JSON.parse(bodyText.value)
      return true
    } catch {
      return false
    }
  })

  const isDenied = computed(() => {
    const code = response.value?.code
    return code === 407 || code === 403
  })

  /** 构建器未完成行数：大于 0 时禁止发送（设计方案 4.4），通过简单计数传入避免循环依赖 */
  const builderPending = ref(0)

  const setBuilderPending = (count: number): void => {
    builderPending.value = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
  }

  const sendDisabled = computed(
    () => sending.value || !isBodyValid.value || !serverStore.isRunning || builderPending.value > 0,
  )

  const setBodyText = (value: string): void => {
    bodyText.value = value
  }

  const setBodyValid = (value: boolean): void => {
    bodyValid.value = value
  }

  const setIdentity = (value: ConsoleIdentity): void => {
    identity.value = value
    identityTouched.value = true
  }

  const setEndpoint = (value: ConsoleEndpoint): void => {
    endpoint.value = value
    if (identityTouched.value) return
    identity.value = READ_CONSOLE_ENDPOINTS.includes(value) ? guestIdentity() : ownerIdentity()
  }

  const getToken = async (baseUrl: string): Promise<string | null> => {
    if (identity.value.role === 'GUEST') return null
    const cacheKey = `${baseUrl}|${identity.value.role}|${identity.value.userId}`
    const cached = tokenCache.get(cacheKey)
    if (cached && cached.expiresAt - TOKEN_EXPIRY_MARGIN_MS > Date.now()) {
      return cached.token
    }
    const issued = await window.apijson.admin.call('auth.issueToken', {
      role: identity.value.role,
      id: identity.value.userId,
    })
    tokenCache.set(cacheKey, { token: issued.token, expiresAt: issued.expiresAt })
    return issued.token
  }

  const recordHistory = (httpStatus: number, code: number | null): void => {
    const item: ConsoleHistoryItem = {
      time: Date.now(),
      endpoint: endpoint.value,
      role: identity.value.role,
      userId: identity.value.userId,
      bodyText: bodyText.value,
      httpStatus,
      code,
    }
    history.value = saveConsoleHistory([item, ...history.value])
  }

  const send = async (): Promise<void> => {
    if (sending.value) return
    if (!isBodyValid.value) {
      sendError.value = '请求体不是合法的 JSON，请修正后再发送'
      return
    }
    if (!serverStore.isRunning) {
      sendError.value = '请先启动服务'
      return
    }
    sending.value = true
    sendError.value = ''
    const baseUrl = serverStore.baseUrl
    try {
      let token: string | null = null
      if (identity.value.role !== 'GUEST') {
        try {
          token = await getToken(baseUrl)
        } catch (error) {
          sendError.value = `获取访问令牌失败：${error instanceof Error ? error.message : String(error)}`
          return
        }
      }
      const result: ConsoleRequestResult = await sendConsoleRequest(
        baseUrl,
        endpoint.value,
        bodyText.value,
        token,
        serverStore.globalPrefix,
      )
      response.value = {
        httpStatus: result.httpStatus,
        elapsedMs: result.elapsedMs,
        requestId: result.requestId,
        code: extractCode(result.body),
        msg: extractMsg(result.body),
        body: result.body,
        bodyText: result.bodyText,
      }
      recordHistory(result.httpStatus, response.value.code)
    } catch (error) {
      sendError.value = error instanceof Error ? error.message : String(error)
      response.value = null
      recordHistory(0, null)
    } finally {
      sending.value = false
    }
  }

  const applyExample = (name: string): void => {
    const example = CONSOLE_EXAMPLES.find((item) => item.name === name)
    if (!example) return
    endpoint.value = example.endpoint
    bodyText.value = example.bodyText
    identity.value = { ...example.identity }
    identityTouched.value = true
    sendError.value = ''
  }

  const formatBody = (): boolean => {
    try {
      const parsed: unknown = JSON.parse(bodyText.value)
      bodyText.value = JSON.stringify(parsed, null, 2)
      return true
    } catch {
      return false
    }
  }

  const restoreHistory = (item: ConsoleHistoryItem): void => {
    endpoint.value = item.endpoint as ConsoleEndpoint
    bodyText.value = item.bodyText
    identity.value = { role: item.role as ConsoleRole, userId: item.userId }
    identityTouched.value = true
    sendError.value = ''
  }

  const clearHistory = (): void => {
    history.value = saveConsoleHistory([])
  }

  const resendAsOwner = async (): Promise<void> => {
    setIdentity({ role: 'OWNER', userId: Math.max(1, identity.value.userId) })
    await send()
  }

  return {
    endpoint,
    bodyText,
    bodyValid,
    identity,
    sending,
    sendError,
    response,
    history,
    builderPending,
    isBodyValid,
    isDenied,
    sendDisabled,
    setBodyText,
    setBodyValid,
    setBuilderPending,
    setIdentity,
    setEndpoint,
    send,
    applyExample,
    formatBody,
    restoreHistory,
    clearHistory,
    resendAsOwner,
  }
})
