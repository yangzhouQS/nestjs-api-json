import { describe, expect, it } from 'vitest'
import { createLoopbackTransport, RpcClient, RpcHost } from './rpc-protocol'

describe('进程间通信协议', () => {
  it('请求与响应成对匹配并返回结果', async () => {
    const { client, server } = createLoopbackTransport()
    const host = new RpcHost(server)
    const remote = new RpcClient(client)
    host.handle('echo', (params) => ({ echo: params }))
    await expect(remote.call('echo', 'hi')).resolves.toEqual({ echo: 'hi' })
  })

  it('并发调用不会串结果', async () => {
    const { client, server } = createLoopbackTransport()
    const host = new RpcHost(server)
    const remote = new RpcClient(client)
    host.handle('value', (params) => params)
    const results = await Promise.all([remote.call('value', 1), remote.call('value', 2), remote.call('value', 3)])
    expect(results).toEqual([1, 2, 3])
  })

  it('处理函数抛出的错误码与消息被原样传回', async () => {
    const { client, server } = createLoopbackTransport()
    const host = new RpcHost(server)
    const remote = new RpcClient(client)
    host.handle('boom', () => {
      throw Object.assign(new Error('表名不合法'), { code: 'INVALID_PARAMS' })
    })
    host.handle('plain', () => {
      throw new Error('普通异常')
    })
    await expect(remote.call('boom')).rejects.toMatchObject({ code: 'INVALID_PARAMS', message: '表名不合法' })
    await expect(remote.call('plain')).rejects.toMatchObject({ code: 'INTERNAL_ERROR', message: '普通异常' })
  })

  it('没有注册的方法走兜底处理函数，兜底也未注册时返回 UNKNOWN_METHOD', async () => {
    const { client, server } = createLoopbackTransport()
    const host = new RpcHost(server)
    const remote = new RpcClient(client)
    await expect(remote.call('missing')).rejects.toMatchObject({ code: 'UNKNOWN_METHOD' })
    host.setFallback((method, params) => ({ method, params }))
    await expect(remote.call('anything', 7)).resolves.toEqual({ method: 'anything', params: 7 })
  })

  it('事件推送给订阅者，退订后不再收到', async () => {
    const { client, server } = createLoopbackTransport()
    const host = new RpcHost(server)
    const remote = new RpcClient(client)
    const seen: unknown[] = []
    const unsubscribe = remote.on('log', (payload) => seen.push(payload))
    host.emit('log', { level: 'debug' })
    await Promise.resolve()
    unsubscribe()
    host.emit('log', { level: 'error' })
    await Promise.resolve()
    expect(seen).toEqual([{ level: 'debug' }])
  })

  it('超时后拒绝并带 RPC_TIMEOUT', async () => {
    const { client, server } = createLoopbackTransport()
    const host = new RpcHost(server)
    const remote = new RpcClient(client)
    host.handle('slow', () => new Promise(() => undefined))
    await expect(remote.call('slow', undefined, 10)).rejects.toMatchObject({ code: 'RPC_TIMEOUT' })
  })

  it('通道关闭后不再接受新调用，挂起的调用被拒绝', async () => {
    const { client, server } = createLoopbackTransport()
    const host = new RpcHost(server)
    const remote = new RpcClient(client)
    host.handle('slow', () => new Promise(() => undefined))
    const pending = remote.call('slow', undefined, 0)
    remote.close('进程已退出')
    await expect(pending).rejects.toMatchObject({ code: 'RPC_CLOSED' })
    await expect(remote.call('echo')).rejects.toMatchObject({ code: 'RPC_CLOSED' })
  })
})
