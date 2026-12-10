import { join } from 'node:path'
import { RPC_CHANNEL_TYPE, RpcHost } from '@shared/rpc-protocol'
import type { ServerModule } from '@shared/server-contract'
import { attachServerHandlers } from './server-rpc'

function loadServerModule(): ServerModule {
  const serverDir = process.env.APIJSON_SERVER_DIR
  if (!serverDir) throw new Error('缺少环境变量 APIJSON_SERVER_DIR，无法定位服务端产物')
  const entry = join(serverDir, 'dist', 'bootstrap', 'create-server.js')
  return require(entry) as ServerModule
}

process.parentPort.on('message', (event) => {
  const type = (event.data as { type?: unknown } | null)?.type
  const [port] = event.ports
  if (type !== RPC_CHANNEL_TYPE || !port) return
  const host = new RpcHost({
    postMessage: (data) => port.postMessage(data),
    onMessage: (handler) => {
      port.on('message', (messageEvent) => handler(messageEvent.data))
      port.start()
    },
  })
  attachServerHandlers(host, {
    loadModule: () => loadServerModule(),
    setEnv: (env) => {
      for (const [key, value] of Object.entries(env)) {
        if (typeof value === 'string') process.env[key] = value
      }
    },
    onLog: (entry) => host.emit('log', entry),
    exit: (code) => process.exit(code),
  })
})
