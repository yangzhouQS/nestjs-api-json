import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { ApijsonDesktopApi } from '@shared/desktop-api'
import {
  defaultShapeForEndpoint,
  linkedEndpoint,
  useBuilderStore,
} from '@renderer/stores/builder-store'
import { useConsoleStore } from '@renderer/stores/console-store'

;(globalThis as unknown as Record<string, unknown>).window = {
  apijson: { admin: { call: vi.fn() } } as unknown as ApijsonDesktopApi,
}

const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

describe('builder store 同步', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('初始按现有文本建立模型', () => {
    const consoleStore = useConsoleStore()
    consoleStore.setBodyText('{"User":{"id":1}}')
    const builder = useBuilderStore()
    expect(builder.parseInvalid).toBe(false)
    expect(builder.model.root?.table).toBe('User')
    expect(builder.model.root?.conditions[0]?.column).toBe('id')
    expect(builder.activePath).toEqual(['User'])
  })

  it('构建器改动写回文本且不触发重新解析（revision 不变）', () => {
    const consoleStore = useConsoleStore()
    consoleStore.setBodyText('{"User":{}}')
    const builder = useBuilderStore()
    expect(builder.revision).toBe(1)
    builder.replaceConditions(['User'], [{ column: 'id', operator: 'gt', value: 3 }])
    expect(consoleStore.bodyText).toBe('{\n  "User": {\n    "id>": 3\n  }\n}')
    expect(builder.revision).toBe(1)
  })

  it('文本被外部改动时模型整体重建', async () => {
    const consoleStore = useConsoleStore()
    const builder = useBuilderStore()
    const before = builder.revision
    consoleStore.setBodyText('{"Moment":{"userId":1,"content":"x"}}')
    await flush()
    expect(builder.revision).toBe(before + 1)
    expect(builder.model.root?.table).toBe('Moment')
    expect(builder.model.root?.conditions).toHaveLength(2)
  })

  it('JSON 无效时模型保持上一次的结果且构建器标记为不可用', async () => {
    const consoleStore = useConsoleStore()
    consoleStore.setBodyText('{"User":{}}')
    const builder = useBuilderStore()
    const previous = JSON.parse(JSON.stringify(builder.model)) as typeof builder.model
    consoleStore.setBodyText('{"User":')
    await flush()
    expect(builder.parseInvalid).toBe(true)
    expect(builder.model).toEqual(previous)
    expect(builder.builderUsable).toBe(false)
    expect(builder.builderUnavailableReason).toContain('语法错误')
  })

  it('未完成行数并入 console-store 的发送禁用', () => {
    const consoleStore = useConsoleStore()
    const builder = useBuilderStore()
    expect(consoleStore.builderPending).toBe(0)
    builder.setPending('conditions', 2)
    expect(consoleStore.builderPending).toBe(2)
    builder.setPending('write', 1)
    expect(consoleStore.builderPending).toBe(3)
    builder.setPending('conditions', 0)
    expect(consoleStore.builderPending).toBe(1)
  })

  it('从表目录选表：无主表时创建全选节点并写回文本', () => {
    const builder = useBuilderStore()
    builder.selectRootTable('User')
    expect(builder.model.root?.table).toBe('User')
    expect(builder.model.root?.fields).toEqual({ mode: 'all', picks: [] })
    expect(consoleText(builder)).toBe('{"User":{}}')
  })

  it('更换主表清空字段、条件、排序与关联', () => {
    const builder = useBuilderStore()
    builder.selectRootTable('User')
    builder.replaceConditions(['User'], [{ column: 'id', operator: 'eq', value: 1 }])
    builder.setFieldsExplicit(['User'], ['id', 'name'])
    builder.addChildRelation(['User'], { table: 'Comment', column: 'userId' }, 'id')
    builder.selectRootTable('Moment')
    expect(builder.model.root?.table).toBe('Moment')
    expect(builder.model.root?.conditions).toEqual([])
    expect(builder.model.root?.fields.mode).toBe('all')
    expect(builder.model.root?.relations).toEqual([])
    expect(consoleText(builder)).toBe('{"Moment":{}}')
    expect(builder.activePath).toEqual(['Moment'])
  })

  it('端点在界面上切换时按新端点重新解析并联动形态', async () => {
    const consoleStore = useConsoleStore()
    consoleStore.setBodyText('{"[]":{"count":5,"User":{"id>":1}}}')
    consoleStore.setEndpoint('gets')
    const builder = useBuilderStore()
    await flush()
    expect(builder.model.shape).toBe('array')
    expect(builder.model.root?.paging).toEqual({ count: 5 })

    consoleStore.setEndpoint('get')
    builder.conformToEndpoint()
    expect(consoleText(builder)).toBe('{"User":{"id>":1}}')
    expect(builder.model.shape).toBe('object')
    expect(builder.model.root?.paging).toEqual({})
  })

  it('读取端点切到写入端点：条件变成数据字段', () => {
    const consoleStore = useConsoleStore()
    consoleStore.setBodyText('{"Moment":{"id":1}}')
    const builder = useBuilderStore()
    consoleStore.setEndpoint('post')
    builder.conformToEndpoint()
    expect(builder.model.root?.conditions).toHaveLength(0)
    expect(builder.model.root?.data.map((field) => field.column)).toEqual(['id'])
    expect(consoleText(builder)).toBe('{"Moment":{"id":1}}')
  })

  it('数组包装的请求切到写入端点时自动变为单对象', () => {
    const consoleStore = useConsoleStore()
    consoleStore.setEndpoint('gets')
    consoleStore.setBodyText('{"[]":{"count":3,"User":{}}}')
    const builder = useBuilderStore()
    consoleStore.setEndpoint('post')
    builder.conformToEndpoint()
    expect(builder.model.shape).toBe('object')
    expect(consoleText(builder)).toBe('{"User":{}}')
  })

  it('crud 端点与批量读请求不可用并给出原因', () => {
    const consoleStore = useConsoleStore()
    consoleStore.setBodyText('{"User":{}}')
    const builder = useBuilderStore()
    consoleStore.setEndpoint('crud')
    builder.syncFromText()
    expect(builder.builderUsable).toBe(false)
    expect(builder.builderUnavailableReason).toContain('crud')

    consoleStore.setEndpoint('gets')
    consoleStore.setBodyText('{"Comment":[{"id":1}]}')
    builder.syncFromText()
    expect(builder.model.shape).toBe('batch')
    expect(builder.builderUsable).toBe(false)
    expect(builder.builderUnavailableReason).toContain('批量写入')
  })

  it('当前节点路径可切换，子表路径经关联解析', async () => {
    const consoleStore = useConsoleStore()
    consoleStore.setBodyText('{"User":{"id":1,"Comment":{"userId@":"/User/id"}}}')
    const builder = useBuilderStore()
    await flush()
    builder.setCurrentPath(['User', 'Comment'])
    expect(builder.currentNode?.table).toBe('Comment')
    builder.replaceConditions(['User', 'Comment'], [{ column: 'toId', operator: 'eq', value: 0 }])
    expect(JSON.parse(consoleText(builder)).User.Comment.toId).toBe(0)
    builder.setCurrentPath(['Moment'])
    expect(builder.currentNode?.table).toBe('User')
  })

  it('形态与端点的联动函数', () => {
    expect(defaultShapeForEndpoint('get')).toBe('object')
    expect(defaultShapeForEndpoint('heads')).toBe('array')
    expect(defaultShapeForEndpoint('post')).toBe('object')
    expect(linkedEndpoint('get', 'array')).toBe('gets')
    expect(linkedEndpoint('head', 'array')).toBe('heads')
    expect(linkedEndpoint('gets', 'object')).toBe('get')
    expect(linkedEndpoint('heads', 'object')).toBe('head')
    expect(linkedEndpoint('post', 'array')).toBe('post')
  })
})

function consoleText(builder: ReturnType<typeof useBuilderStore>): string {
  return JSON.stringify(JSON.parse(useConsoleStore().bodyText))
}





