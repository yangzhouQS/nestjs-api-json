import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  cleanupTempDir,
  closeDesktop,
  createUserDataDir,
  launchDesktop,
  switchRoute,
  waitForRunning,
  type ElectronApp,
} from './helpers'

interface RequestSample {
  name: string
  endpoint: string
  identity: string
  expect?: string
  body: unknown
}

const samples = JSON.parse(
  readFileSync(resolve(process.cwd(), 'test/fixtures/request-samples.json'), 'utf8'),
) as RequestSample[]

test.describe.configure({ mode: 'serial' })

const userData = createUserDataDir()
let app: ElectronApp
let page: Page

test.beforeAll(async () => {
  app = await launchDesktop(userData)
  page = await app.firstWindow()
  await waitForRunning(page)
  await switchRoute(page, '#/console')
  await page.waitForSelector('.endpoint-picker', { timeout: 15000 })
})

test.afterAll(async () => {
  if (app) {
    await closeDesktop(app)
  }
  await cleanupTempDir(userData)
})

async function setEndpoint(page: Page, endpoint: string): Promise<void> {
  await page.locator(`.endpoint-picker .el-radio-button:has(span:text-is("/${endpoint}"))`).click()
  await page.waitForTimeout(120)
}

async function setIdentity(page: Page, identity: string): Promise<void> {
  const label = identity === 'GUEST' ? '游客' : identity
  await page.click('.console-toolbar .identity-role')
  await page
    .locator('.el-select-dropdown:visible .el-select-dropdown__item')
    .filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) })
    .first()
    .click()
  await page.waitForTimeout(120)
}

async function typeBody(page: Page, body: unknown): Promise<void> {
  // 选中全部内容后用粘贴事件替换，绕开 CodeMirror 括号自动补全对逐字输入的干扰
  await page.click('.request-editor-area .cm-content')
  await page.keyboard.press('Control+A')
  await page.evaluate((text) => {
    const doc = document as unknown as { querySelector(sel: string): { focus(): void; dispatchEvent(event: Event): boolean } | null }
    const element = doc.querySelector('.request-editor-area .cm-content')
    if (!element) return
    const win = window as unknown as {
      DataTransfer: new () => { setData(type: string, value: string): void }
      ClipboardEvent: new (type: string, init: { clipboardData: unknown; bubbles: boolean; cancelable: boolean }) => Event
    }
    const dataTransfer = new win.DataTransfer()
    dataTransfer.setData('text/plain', text)
    element.dispatchEvent(
      new win.ClipboardEvent('paste', { clipboardData: dataTransfer, bubbles: true, cancelable: true }),
    )
  }, JSON.stringify(body, null, 2))
  await page.waitForTimeout(200)
}

test.beforeEach(async () => {
  // 每个样本都从调试台页开始
  await switchRoute(page, '#/console')
  await page.waitForSelector('.endpoint-picker', { timeout: 15000 })
})

for (const sample of samples) {
  test(`样本发送：${sample.name}（${sample.endpoint} / ${sample.identity}）`, async () => {
    test.info().annotations.push({ type: 'sample', description: sample.name })
    await setEndpoint(page, sample.endpoint)
    await setIdentity(page, sample.identity)
    await typeBody(page, sample.body)
    await page.click('button:has-text("发送")')
    const expected = sample.expect === 'reject' ? '407' : '200'
    await expect(page.locator('.response-summary .summary-code')).toHaveText(expected, {
      timeout: 20000,
    })
  })
}



