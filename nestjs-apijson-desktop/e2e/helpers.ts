import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'

export type ElectronApp = {
  firstWindow(): Promise<Page>
  close(): Promise<void>
  process(): { kill(): void } | null
}

type ElectronLauncher = {
  launch(options: {
    executablePath: string
    args: string[]
    cwd: string
    env: Record<string, string>
  }): Promise<ElectronApp>
}

const projectRoot = process.cwd()
const requireFromProject = createRequire(join(projectRoot, 'package.json'))
const electronExecutable = requireFromProject('electron') as string
const { _electron } = requireFromProject('@playwright/test') as { _electron: ElectronLauncher }

// 设置 APIJSON_E2E_EXECUTABLE（相对工程根目录或绝对路径）时，直接驱动打包后的可执行文件，而不是开发态的 electron .
const packagedExecutable = process.env.APIJSON_E2E_EXECUTABLE
  ? resolve(projectRoot, process.env.APIJSON_E2E_EXECUTABLE)
  : ''

const sleep = (ms: number) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

export function createUserDataDir(): string {
  return mkdtempSync(join(tmpdir(), 'apijson-desktop-e2e-'))
}

export async function launchDesktop(userData: string): Promise<ElectronApp> {
  return _electron.launch({
    executablePath: packagedExecutable || electronExecutable,
    args: packagedExecutable ? [] : ['.'],
    cwd: projectRoot,
    env: { ...process.env, APIJSON_DESKTOP_USER_DATA: userData } as Record<string, string>,
  })
}

export async function closeDesktop(app: ElectronApp): Promise<void> {
  try {
    await app.close()
  } catch {
    try {
      app.process()?.kill()
    } catch {
    }
  }
  await sleep(1500)
}

export async function waitForRunning(page: Page): Promise<void> {
  await page.waitForSelector('text=运行中', { timeout: 30000 })
}

export async function switchRoute(page: Page, route: string): Promise<void> {
  await page.evaluate((target: string) => {
    window.location.hash = target
  }, route)
}

export async function setRequestBody(page: Page, body: string): Promise<void> {
  await page.click('.request-editor-area .cm-content')
  await page.keyboard.press('Control+A')
  await page.keyboard.type(body)
}

export async function cleanupTempDir(directory: string): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      rmSync(directory, { recursive: true, force: true })
      return
    } catch {
      await sleep(300)
    }
  }
}

declare global {
  interface ApijsonAdminRow {
    name: string
    gets: string[]
  }
  interface DomElementLike {
    textContent: string | null
    closest(selector: string): DomElementLike | null
  }
  interface Document {
    querySelectorAll(selector: string): DomElementLike[]
  }
  interface Window {
    apijson: {
      server: {
        getStatus(): Promise<{ baseUrl: string; state?: string; globalPrefix?: string }>
        restart(): Promise<{ baseUrl: string; state?: string; globalPrefix?: string }>
      }
      settings: { save(patch: Record<string, unknown>): Promise<unknown> }
      admin: { call(method: string, params?: Record<string, unknown>): Promise<{ rows: ApijsonAdminRow[] }> }
    }
    location: { hash: string }
  }
  var document: Document
  var window: Window
}
