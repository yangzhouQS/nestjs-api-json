import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const serverRoot = resolve(desktopRoot, '..', 'nestjs-apijson-server')
const runtimeRoot = join(desktopRoot, 'server-runtime')
const commandTimeoutMs = 15 * 60 * 1000

function runCommand(commandLine, cwd) {
  const result = spawnSync(commandLine, {
    cwd,
    shell: true,
    stdio: 'inherit',
    env: process.env,
    timeout: commandTimeoutMs,
  })
  if (result.error) {
    throw new Error(`无法执行 ${commandLine}：${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(`${commandLine} 失败，退出码 ${result.status}`)
  }
}

function directorySize(directory) {
  let totalBytes = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) {
      totalBytes += directorySize(fullPath)
    } else if (entry.isFile()) {
      totalBytes += statSync(fullPath).size
    }
  }
  return totalBytes
}

function formatMb(totalBytes) {
  return (totalBytes / 1024 / 1024).toFixed(1)
}

function run() {
  if (!existsSync(join(serverRoot, 'package.json'))) {
    throw new Error(`找不到服务端工程：${serverRoot}`)
  }

  console.log(`[1/4] 构建服务端产物：npm run build（${serverRoot}）`)
  runCommand('npm run build', serverRoot)
  const serverDist = join(serverRoot, 'dist')
  if (!existsSync(join(serverDist, 'main.js'))) {
    throw new Error('服务端构建完成但 dist/main.js 不存在')
  }

  console.log('[2/4] 重建 server-runtime 并复制 dist')
  rmSync(runtimeRoot, { recursive: true, force: true })
  cpSync(serverDist, join(runtimeRoot, 'dist'), { recursive: true })

  const serverPackage = JSON.parse(readFileSync(join(serverRoot, 'package.json'), 'utf8'))
  const runtimePackage = {
    name: 'apijson-server-runtime',
    version: serverPackage.version,
    private: true,
    main: 'dist/main.js',
    dependencies: serverPackage.dependencies ?? {},
  }
  writeFileSync(join(runtimeRoot, 'package.json'), `${JSON.stringify(runtimePackage, null, 2)}\n`)

  console.log('[3/4] 安装生产依赖：npm install --omit=dev --ignore-scripts --no-audit --no-fund')
  runCommand('npm install --omit=dev --ignore-scripts --no-audit --no-fund', runtimeRoot)

  console.log('[4/4] 自检')
  const bootstrapPath = join(runtimeRoot, 'dist', 'bootstrap', 'create-server.js')
  if (!existsSync(bootstrapPath)) {
    throw new Error(`自检失败：${bootstrapPath} 不存在`)
  }
  if (!existsSync(join(runtimeRoot, 'dist', 'main.js'))) {
    throw new Error('自检失败：server-runtime/dist/main.js 不存在')
  }
  const sqlite3Path = join(runtimeRoot, 'node_modules', 'sqlite3')
  if (existsSync(sqlite3Path)) {
    throw new Error(`自检失败：${sqlite3Path} 不应存在，服务端依赖清理可能回退`)
  }

  const dependencyCount = Object.keys(runtimePackage.dependencies).length
  const totalMb = formatMb(directorySize(runtimeRoot))
  console.log(`摘要：dist/bootstrap/create-server.js 存在；node_modules/sqlite3 不存在`)
  console.log(`摘要：生产依赖包数 ${dependencyCount}；server-runtime 总大小 ${totalMb} MB`)
  console.log('PACK OK')
}

try {
  run()
} catch (error) {
  console.error(`PACK FAILED：${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
