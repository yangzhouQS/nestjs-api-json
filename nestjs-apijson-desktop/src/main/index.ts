import { app, BrowserWindow, dialog, shell } from 'electron'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { handleAppScheme, registerAppScheme } from './app-protocol'
import {
  FORK_TIME_ENV,
  buildConnectionConfig,
  buildServerEnv,
  describeDataSource,
  prepareDataSource,
} from './env-builder'
import { registerIpc } from './ipc'
import { LogBuffer } from './log-buffer'
import { APP_USER_DATA_NAME, corsOrigins, resolveServerDir } from './paths'
import { spawnElectronSession } from './process-launcher'
import { SafeStorageCipher } from './secret-cipher'
import { ServerSupervisor } from './server-supervisor'
import { JWT_SECRET_KEY, MYSQL_PASSWORD_KEY, SettingsStore } from './settings-store'
import { createMainWindow } from './window'

registerAppScheme()

const SMOKE_LIFETIME_MS = 8000
const smokeMode = process.env.APIJSON_DESKTOP_SMOKE === '1'

function resolveUserData(): { dir: string; temporary: boolean } {
  const override = process.env.APIJSON_DESKTOP_USER_DATA
  if (override) return { dir: override, temporary: false }
  if (smokeMode) {
    return { dir: join(app.getPath('temp'), `apijson-desktop-smoke-${process.pid}`), temporary: true }
  }
  return { dir: join(app.getPath('appData'), APP_USER_DATA_NAME), temporary: false }
}

const userData = resolveUserData()
app.setPath('userData', userData.dir)

const logBuffer = new LogBuffer()
let supervisor: ServerSupervisor | null = null
let mainWindow: BrowserWindow | null = null
let quitting = false

function announce(text: string): void {
  console.log(text)
  const file = process.env.APIJSON_DESKTOP_RESULT_FILE
  if (file) {
    try {
      writeFileSync(file, text, 'utf8')
    } catch {
      return
    }
  }
}

function quitApp(code: number): void {
  if (userData.temporary && existsSync(userData.dir)) {
    rmSync(userData.dir, { recursive: true, force: true })
  }
  app.exit(code)
}

function pushDesktopLog(level: 'log' | 'warn' | 'error', message: string): void {
  logBuffer.push({ time: Date.now(), level, scope: 'Desktop', message })
}

async function captureSmokeScreenshot(file: string): Promise<void> {
  const window = mainWindow
  if (!window) return
  const route = process.env.APIJSON_DESKTOP_ROUTE
  if (route) {
    await window.webContents.executeJavaScript(`location.hash = ${JSON.stringify(route)}`).catch(() => undefined)
  }
  const deadline = Date.now() + 6000
  while (window.webContents.isLoading() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  await new Promise((resolve) => setTimeout(resolve, 2000))
  const image = await window.webContents.capturePage()
  writeFileSync(file, image.toPNG(), 'utf8')
  announce(`APIJSON_DESKTOP_SCREENSHOT ${file}`)
}

async function bootstrap(): Promise<void> {
  handleAppScheme()
  const isPackaged = app.isPackaged
  const userDataDir = app.getPath('userData')
  const store = new SettingsStore(userDataDir, new SafeStorageCipher())
  // fork 时就注入的变量：服务端模块在被加载的那一刻就会读取其中一部分（如 IGNORE_ENV_FILE），
  // 而连接测试会先于 start 触发模块加载，所以不能等到 start 才注入
  const serverEnv = { ...FORK_TIME_ENV, APIJSON_SERVER_DIR: resolveServerDir(isPackaged) }
  const currentSecrets = (): string | null => store.getSecret(MYSQL_PASSWORD_KEY)
  const currentSettings = (): ReturnType<SettingsStore['getSettings']> => store.getSettings()

  const instance = new ServerSupervisor({
    spawn: () =>
      spawnElectronSession(serverEnv, (line) => {
        const message = line.trimEnd()
        if (message) pushDesktopLog('log', message)
      }),
    preflightParams: () => {
      const settings = currentSettings()
      prepareDataSource(settings, userDataDir)
      return buildConnectionConfig(settings, userDataDir, currentSecrets())
    },
    startParams: () => {
      const settings = currentSettings()
      return {
        env: buildServerEnv(settings, userDataDir, store.ensureJwtSecret(), currentSecrets()),
        // 打包版只放行应用自身的来源，开发服务器来源仅开发态放行
        corsOrigins: corsOrigins(),
        globalPrefix: settings.server.globalPrefix,
        port: settings.server.port,
      }
    },
    describeDataSource: () => describeDataSource(currentSettings()),
    describeGlobalPrefix: () => currentSettings().server.globalPrefix,
    onServerLog: (entry) => logBuffer.push(entry),
  })
  supervisor = instance

  const withSavedPassword = (params: unknown): unknown => {
    if (!params || typeof params !== 'object') return params
    const { useSavedPassword, ...rest } = params as Record<string, unknown>
    if (!useSavedPassword) return rest
    const saved = currentSecrets()
    if (rest.type === 'mysql' && rest.password === undefined && saved) rest.password = saved
    return rest
  }

  instance.onStatus((status) => {
    mainWindow?.webContents.send('apijson:server:status', status)
    if (status.state !== 'running' && status.state !== 'starting' && status.state !== 'stopping') {
      pushDesktopLog(status.state === 'stopped' ? 'log' : 'error', `服务状态：${status.state}${status.lastError ? `，${status.lastError}` : ''}`)
    }
  })
  logBuffer.subscribe((entry) => mainWindow?.webContents.send('apijson:logs:entry', entry))

  mainWindow = createMainWindow()
  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      console.log(`[renderer] ${message} (${sourceId}:${line})`)
    }
  })
  registerIpc({
    getWindow: () => mainWindow,
    getStatus: () => instance.getStatus(),
    startServer: () => instance.start(),
    stopServer: () => instance.stop(),
    restartServer: () => instance.restart(),
    callAdmin: (method, params) => instance.callAdmin(method, params),
    testConnection: (params) => instance.testConnection(withSavedPassword(params)),
    getSettings: () => store.getSettings(),
    saveSettings: (patch) => store.saveSettings(patch),
    setPassword: (key, value) => store.setSecret(key, value),
    hasSecret: (key) => store.hasSecret(key),
    getLogsText: () => logBuffer.toText(),
    clearLogs: () => logBuffer.clear(),
    getAppInfo: () => ({
      platform: process.platform,
      version: app.getVersion(),
      userDataDir: userDataDir,
    }),
    chooseSqliteFile: async (defaultPath) => {
      const options = {
        title: '选择 SQLite 数据库文件',
        defaultPath,
        properties: ['openFile' as const, 'createDirectory' as const],
        filters: [{ name: 'SQLite 数据库', extensions: ['db', 'sqlite', 'sqlite3'] }],
      }
      const picked = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
      return picked.canceled ? null : (picked.filePaths[0] ?? null)
    },
    openUserDataFolder: async () => {
      const failure = await shell.openPath(userDataDir)
      if (failure) throw new Error(failure)
    },
    exportLogs: async (text) => {
      const options = { title: '导出日志', defaultPath: join(app.getPath('documents'), 'apijson-desktop-logs.txt') }
      const picked = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
      if (picked.canceled || !picked.filePath) return null
      writeFileSync(picked.filePath, text, 'utf8')
      return picked.filePath
    },
  })
  pushDesktopLog('log', `桌面版启动，数据目录：${userDataDir}`)

  if (store.getSettings().server.autoStart) {
    await instance.start()
  }
  if (smokeMode) {
    const status = instance.getStatus()
    if (status.state === 'running') {
      announce(`APIJSON_DESKTOP_READY ${status.baseUrl ?? ''}`)
      const screenshot = process.env.APIJSON_DESKTOP_SCREENSHOT
      if (screenshot) {
        await captureSmokeScreenshot(screenshot).catch((error: unknown) => {
          announce(`APIJSON_DESKTOP_SCREENSHOT_FAILED ${error instanceof Error ? error.message : String(error)}`)
        })
      }
      setTimeout(() => quitApp(0), SMOKE_LIFETIME_MS)
    } else {
      announce(`APIJSON_DESKTOP_FAILED ${status.lastError || status.state}`)
      quitApp(1)
    }
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows()
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.on('window-all-closed', () => {
    app.quit()
  })
  app.on('before-quit', (event) => {
    if (quitting) {
      event.preventDefault()
      return
    }
    quitting = true
    event.preventDefault()
    const pending = supervisor ? supervisor.stop() : Promise.resolve(null)
    void pending.then(
      () => quitApp(0),
      () => quitApp(0),
    )
  })
  void app.whenReady().then(bootstrap).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    announce(`APIJSON_DESKTOP_FAILED ${message}`)
    quitApp(1)
  })
}
