import { BrowserWindow } from 'electron'
import { APP_TITLE, PRELOAD_PATH, rendererUrl } from './paths'

export function createMainWindow(): BrowserWindow {
  const url = rendererUrl()
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: APP_TITLE,
    backgroundColor: '#f5f7fa',
    show: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, target) => {
    if (!target.startsWith(url)) event.preventDefault()
  })
  window.loadURL(url).catch((error: Error) => {
    console.error(`[desktop] 页面加载失败：${error.message}`)
  })
  return window
}
