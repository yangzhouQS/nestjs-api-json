import { MessageChannelMain, utilityProcess } from 'electron'
import { RPC_CHANNEL_TYPE, RpcClient, type RpcTransport } from '@shared/rpc-protocol'
import type { ServerLogEntry } from '@shared/server-contract'
import { SERVER_ENTRY_PATH } from './paths'
import type { SupervisorSession } from './server-supervisor'

export function spawnElectronSession(
  env: Record<string, string>,
  onStdioLine: (line: string) => void,
): SupervisorSession {
  const child = utilityProcess.fork(SERVER_ENTRY_PATH, [], {
    stdio: 'pipe',
    serviceName: 'apijson-server',
    env: { ...process.env, ...env },
  })
  const { port1, port2 } = new MessageChannelMain()
  child.postMessage({ type: RPC_CHANNEL_TYPE }, [port1])
  const transport: RpcTransport = {
    postMessage: (data) => port2.postMessage(data),
    onMessage: (handler) => {
      port2.on('message', (event) => handler(event.data))
      port2.start()
    },
  }
  const client = new RpcClient(transport)
  child.on('exit', () => client.close('服务进程已退出'))
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (chunk: unknown) => onStdioLine(String(chunk)))
  }
  return {
    process: child,
    call: (method, params, timeoutMs) => client.call(method, params, timeoutMs),
    onLog: (handler: (entry: ServerLogEntry) => void) => {
      client.on<ServerLogEntry>('log', (entry) => handler(entry))
    },
  }
}
