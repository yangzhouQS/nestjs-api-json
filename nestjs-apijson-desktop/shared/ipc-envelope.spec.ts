import { describe, expect, it } from 'vitest'
import { isIpcEnvelope, runIpcHandler, toIpcError, unwrapIpcEnvelope } from './ipc-envelope'

describe('进程间通信的结果封装', () => {
  it('成功时把返回值放在 value 里', async () => {
    const envelope = await runIpcHandler(() => ({ answer: 42 }))
    expect(envelope).toEqual({ ok: true, value: { answer: 42 } })
    expect(unwrapIpcEnvelope(envelope)).toEqual({ answer: 42 })
  })

  it('失败时保留错误码与消息，还原后仍是带错误码的 Error', async () => {
    const envelope = await runIpcHandler(() => {
      throw Object.assign(new Error('权限表不存在，请先初始化系统表'), { code: 'ACCESS_TABLE_MISSING' })
    })
    expect(envelope).toEqual({
      ok: false,
      error: { code: 'ACCESS_TABLE_MISSING', message: '权限表不存在，请先初始化系统表' },
    })
    let caught: unknown
    try {
      unwrapIpcEnvelope(envelope)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    expect(caught).toMatchObject({ code: 'ACCESS_TABLE_MISSING', message: '权限表不存在，请先初始化系统表' })
  })

  it('经过结构化克隆（模拟跨进程传递）后错误码不丢失', async () => {
    const envelope = await runIpcHandler(() => Promise.reject(Object.assign(new Error('服务未运行'), { code: 'SERVER_NOT_RUNNING' })))
    const transferred = JSON.parse(JSON.stringify(envelope))
    expect(isIpcEnvelope(transferred)).toBe(true)
    expect(() => unwrapIpcEnvelope(transferred as typeof envelope)).toThrow(
      expect.objectContaining({ code: 'SERVER_NOT_RUNNING', message: '服务未运行' }),
    )
  })

  it('没有错误码的异常与普通值都能转换', () => {
    expect(toIpcError(new Error('普通异常'))).toEqual({ code: 'IPC_ERROR', message: '普通异常' })
    expect(toIpcError('字符串错误')).toEqual({ code: 'IPC_ERROR', message: '字符串错误' })
    expect(toIpcError({ reason: 'x' })).toEqual({ code: 'IPC_ERROR', message: JSON.stringify({ reason: 'x' }) })
    expect(toIpcError(null)).toEqual({ code: 'IPC_ERROR', message: 'null' })
  })
})
