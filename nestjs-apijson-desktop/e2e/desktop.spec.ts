import { expect, test, type Page } from '@playwright/test'
import {
  cleanupTempDir,
  closeDesktop,
  createUserDataDir,
  launchDesktop,
  setRequestBody,
  switchRoute,
  waitForRunning,
  type ElectronApp,
} from './helpers'

test.describe.configure({ mode: 'serial' })

const userData = createUserDataDir()
let app: ElectronApp
let page: Page

async function readMomentGets(page: Page): Promise<string[]> {
  const list = await page.evaluate(() => window.apijson.admin.call('access.list'))
  return list.rows.find((row) => row.name === 'Moment')?.gets ?? []
}

test.beforeAll(async () => {
  app = await launchDesktop(userData)
  page = await app.firstWindow()
  await waitForRunning(page)
})

test.afterAll(async () => {
  if (app) {
    await closeDesktop(app)
  }
  await cleanupTempDir(userData)
})

test('调试台默认请求返回业务 code 200 且 SQL 条数大于 0', async () => {
  await switchRoute(page, '#/console')
  await page.waitForSelector('text=请求体（JSON）', { timeout: 10000 })
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
  await expect
    .poll(async () => {
      const title = (await page.locator('.sql-title').textContent()) ?? ''
      const match = /（(\d+)\s*条）/.exec(title)
      return match ? Number(match[1]) : 0
    })
    .toBeGreaterThan(0)
})

test('游客请求 Privacy 被拒，切换为 OWNER 重发后通过', async () => {
  await setRequestBody(page, '{"Privacy":{"id":1}}')
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('407', { timeout: 20000 })
  await expect(page.locator('text=切换为 OWNER 重发').first()).toBeVisible({ timeout: 10000 })
  await page.click('button:has-text("切换为 OWNER 重发")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
})

test('权限页 Moment 的 GETS 勾选游客保存后游客可访问', async () => {
  await switchRoute(page, '#/access')
  const momentRow = page.locator('.access-table tbody tr').filter({ hasText: 'Moment' }).first()
  await momentRow.waitFor({ state: 'visible', timeout: 15000 })
  await momentRow.locator('.role-cell').nth(2).click()
  const guestCheckbox = page
    .locator('.role-cell-popover:visible')
    .locator('.el-checkbox')
    .filter({ hasText: '游客' })
  await guestCheckbox.waitFor({ state: 'visible', timeout: 5000 })
  await guestCheckbox.click()
  await page.click('button:has-text("保存")')
  await page.waitForSelector('text=已生效', { timeout: 20000 })
  const guestCode = await page.evaluate(async () => {
    const status = await window.apijson.server.getStatus()
    const response = await fetch(`${status.baseUrl}/gets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ '[]': { Moment: {} } }),
    })
    const body = (await response.json()) as { code: number }
    return body.code
  })
  expect(guestCode).toBe(200)
})

test('数据页查看 User 表数据与结构', async () => {
  await switchRoute(page, '#/data')
  const userItem = page.locator('.table-item').filter({ hasText: 'User' }).first()
  await userItem.waitFor({ state: 'visible', timeout: 15000 })
  await userItem.click()
  await page.waitForSelector('.grid-table td:has-text("Tommy")', { timeout: 15000 })
  await page.locator('.data-tabs .el-tabs__item').filter({ hasText: '结构' }).click()
  await page.waitForSelector('.structure-view', { timeout: 10000 })
  const idRowText = await page.evaluate(() => {
    const cells = Array.from(document.querySelectorAll('.structure-view td'))
    const cell = cells.find((el) => (el.textContent ?? '').trim() === 'id')
    return cell ? (cell.closest('tr')?.textContent ?? '') : ''
  })
  expect(idRowText).toContain('主键')
})

test('重启后权限配置持久化', async () => {
  await closeDesktop(app)
  app = await launchDesktop(userData)
  page = await app.firstWindow()
  await waitForRunning(page)
  await switchRoute(page, '#/access')
  await page.waitForSelector('.access-table tbody tr', { timeout: 15000 })
  const gets = await readMomentGets(page)
  expect(gets).toContain('UNKNOWN')
})

test('恢复默认配置后游客权限清除', async () => {
  await page.click('button:has-text("恢复默认配置")')
  await page.click('.el-message-box__btns button:has-text("恢复默认")')
  await page.waitForSelector('text=已恢复默认配置', { timeout: 20000 })
  const gets = await readMomentGets(page)
  expect(gets).not.toContain('UNKNOWN')
})

test('配置全局前缀后调试台仍能正常请求，界面展示带前缀的接口地址', async () => {
  await page.evaluate(() =>
    window.apijson.settings.save({ server: { globalPrefix: 'api' } }).then(() => window.apijson.server.restart()),
  )
  await waitForRunning(page)
  const status = await page.evaluate(() => window.apijson.server.getStatus())
  expect(status.globalPrefix).toBe('api')

  await switchRoute(page, '#/console')
  await setRequestBody(page, '{"User":{"id":1}}')
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })

  const shown = ((await page.locator('.top-bar .base-url').textContent()) ?? '').trim()
  expect(shown).toBe(`${status.baseUrl}/api`)

  await page.evaluate(() =>
    window.apijson.settings.save({ server: { globalPrefix: '' } }).then(() => window.apijson.server.restart()),
  )
  await waitForRunning(page)
  expect((await page.evaluate(() => window.apijson.server.getStatus())).globalPrefix).toBe('')
})
