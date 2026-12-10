import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const useFixture = process.argv.includes('--fixture')
const argumentValue = (prefix) => {
  const argument = process.argv.find((item) => item.startsWith(prefix))
  return argument ? argument.slice(prefix.length) : ''
}
const screenshotFile = argumentValue('--screenshot=')
const route = argumentValue('--route=')
const exeOverride = argumentValue('--exe=')
const TIMEOUT_MS = 60000
const electronPath = createRequire(import.meta.url)('electron')

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

function request(baseUrl, path, headers = {}) {
  return new Promise((resolvePromise, reject) => {
    const url = new URL(baseUrl)
    const req = http.request({ host: '127.0.0.1', port: url.port, method: 'GET', path, headers }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        body += chunk
      })
      res.on('end', () => resolvePromise({ status: res.statusCode, body }))
    })
    req.setTimeout(8000, () => req.destroy(new Error('请求超时')))
    req.on('error', reject)
    req.end()
  })
}

async function removeDirectory(directory) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      rmSync(directory, { recursive: true, force: true })
      return
    } catch {
      await sleep(300)
    }
  }
}

async function run() {
  const target = exeOverride ? resolve(projectRoot, exeOverride) : null
  if (target && !existsSync(target)) {
    throw new Error(`找不到可执行文件：${target}`)
  }
  if (!target && !existsSync(join(projectRoot, 'out', 'main', 'index.js'))) {
    throw new Error('尚未构建，请先运行 pnpm build')
  }
  const userData = mkdtempSync(join(tmpdir(), 'apijson-desktop-smoke-'))
  const resultFile = join(userData, 'smoke-result.txt')
  const env = {
    ...process.env,
    APIJSON_DESKTOP_SMOKE: '1',
    APIJSON_DESKTOP_USER_DATA: userData,
    APIJSON_DESKTOP_RESULT_FILE: resultFile,
  }
  if (useFixture) {
    env.APIJSON_SERVER_DIR = join(projectRoot, 'test', 'fixtures', 'fake-server')
  } else {
    delete env.APIJSON_SERVER_DIR
  }
  if (screenshotFile) {
    env.APIJSON_DESKTOP_SCREENSHOT = resolve(projectRoot, screenshotFile)
  }
  if (route) {
    env.APIJSON_DESKTOP_ROUTE = route
  }

  const child = target
    ? spawn(target, [], { cwd: dirname(target), env, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(electronPath, ['.'], { cwd: projectRoot, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (chunk) => {
    output += chunk
  })
  child.stderr.on('data', (chunk) => {
    output += chunk
  })
  const exited = new Promise((resolvePromise) => child.once('exit', resolvePromise))

  try {
    const deadline = Date.now() + TIMEOUT_MS
    let announced = ''
    while (Date.now() < deadline && !announced) {
      if (existsSync(resultFile)) {
        announced = readFileSync(resultFile, 'utf8').trim()
        break
      }
      if (child.exitCode !== null) break
      await sleep(150)
    }
    if (!announced.startsWith('APIJSON_DESKTOP_READY ')) {
      throw new Error(announced || `未在 ${TIMEOUT_MS / 1000} 秒内进入运行中。输出：\n${output.slice(-2000)}`)
    }
    const baseUrl = announced.slice('APIJSON_DESKTOP_READY '.length).trim()
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseUrl)) {
      throw new Error(`服务地址不是回环地址：${baseUrl}`)
    }
    const query = await request(baseUrl, '/get?table=User&id=1')
    if (query.status !== 200 || JSON.parse(query.body).code !== 200) {
      throw new Error(`请求 /get 失败：HTTP ${query.status} ${query.body.slice(0, 200)}`)
    }
    if (!useFixture) {
      const forged = await request(baseUrl, '/get?table=User&id=1', { Host: 'evil.example' })
      if (forged.status !== 403) {
        throw new Error(`伪造 Host 头应被拒绝，实际 HTTP ${forged.status}`)
      }
    }
    const label = target ? '打包产物' : useFixture ? '假服务 fixture' : '真实服务端'
    console.log(`SMOKE OK（${label}，${baseUrl}）`)
    if (screenshotFile) {
      const target = resolve(projectRoot, screenshotFile)
      const screenshotDeadline = Date.now() + 15000
      while (Date.now() < screenshotDeadline && !existsSync(target)) {
        if (child.exitCode !== null) break
        await sleep(200)
      }
      if (!existsSync(target)) throw new Error(`截图未生成：${target}。输出：\n${output.slice(-1500)}`)
    }
    return 0
  } finally {
    if (child.exitCode === null) child.kill()
    await Promise.race([exited, sleep(5000)])
    await removeDirectory(userData)
  }
}

run()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`SMOKE FAILED：${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
