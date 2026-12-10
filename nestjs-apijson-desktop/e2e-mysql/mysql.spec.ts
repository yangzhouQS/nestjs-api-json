import { expect, test, type Page } from '@playwright/test'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import {
  cleanupTempDir,
  closeDesktop,
  createUserDataDir,
  launchDesktop,
  setRequestBody,
  switchRoute,
  waitForRunning,
  type ElectronApp,
} from '../e2e/helpers'

// MySQL 场景的端到端测试：只在显式提供连接信息时运行（npm run e2e:mysql）。
// 会在目标实例上重建一个验证库，库名可用 APIJSON_E2E_MYSQL_DATABASE 指定（默认 apijson_desktop_e2e）。
const serverDir = resolve(process.cwd(), '..', 'nestjs-apijson-server')
const requireServer = createRequire(join(serverDir, 'package.json'))

type MysqlConnection = {
  query(sql: string, params?: unknown[]): Promise<unknown>
  end(): Promise<void>
}
const mysql = requireServer('mysql2/promise') as {
  createConnection(options: { host: string; port: number; user: string; password: string; database?: string; charset?: string }): Promise<MysqlConnection>
}

const host = process.env.APIJSON_E2E_MYSQL_HOST || '127.0.0.1'
const port = Number(process.env.APIJSON_E2E_MYSQL_PORT || 0)
const user = process.env.APIJSON_E2E_MYSQL_USER || 'root'
const password = process.env.APIJSON_E2E_MYSQL_PASSWORD || ''
const database = process.env.APIJSON_E2E_MYSQL_DATABASE || 'apijson_desktop_e2e'
if (!port) {
  throw new Error('MySQL 端到端测试需要环境变量 APIJSON_E2E_MYSQL_PORT，请通过 npm run e2e:mysql 运行')
}

test.describe.configure({ mode: 'serial' })

const userData = createUserDataDir()
let app: ElectronApp
let page: Page

async function resetDatabase(): Promise<void> {
  const connection = await mysql.createConnection({ host, port, user, password, charset: 'utf8mb4' })
  await connection.query(`DROP DATABASE IF EXISTS \`${database}\``)
  await connection.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`)
  await connection.query(`USE \`${database}\``)
  await connection.query(`CREATE TABLE app_item (
     id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
     owner_id INT NOT NULL,
     title VARCHAR(200) NOT NULL,
     created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`)
  await connection.query("INSERT INTO app_item (owner_id, title) VALUES (1, '条目-一'), (2, 'item-2'), (3, '条目-三')")
  await connection.end()
}

async function fillMysqlForm(target: Page, ssl: boolean): Promise<void> {
  const item = (label: string) =>
    target
      .locator('.el-form-item')
      .filter({ has: target.locator('.el-form-item__label', { hasText: label }) })
      .first()
  await target.locator('.el-radio-button', { hasText: 'MySQL' }).click()
  await item('主机').locator('input').first().fill(host)
  await item('端口').locator('input').first().fill(String(port))
  await item('用户').locator('input').first().fill(user)
  await item('密码').locator('input').first().fill(password)
  await item('库名').locator('input').first().fill(database)
  const sslSwitch = item('SSL').locator('.el-switch')
  const isOn = (await sslSwitch.getAttribute('class'))?.includes('is-checked') ?? false
  if (isOn !== ssl) {
    await sslSwitch.click()
  }
}

async function testConnectionAndSave(target: Page, previousBaseUrl: string): Promise<void> {
  await target.locator('button', { hasText: '测试连接' }).click()
  const successTag = target.locator('.test-connection .el-tag').filter({ hasText: '连接成功' })
  await expect(successTag).toBeVisible({ timeout: 20000 })
  await expect(successTag).toContainText('8.0', { timeout: 5000 })
  await target.getByRole('button', { name: '保存', exact: true }).click()
  if (previousBaseUrl) {
    await target.locator('.el-message-box').waitFor({ state: 'visible', timeout: 10000 })
    await target.locator('.el-message-box').getByRole('button', { name: '立即重启' }).click()
    await target.waitForFunction(
      (previous) =>
        window.apijson.server
          .getStatus()
          .then((current) => {
            const status = current as { state: string; baseUrl: string }
            return status.state === 'running' && status.baseUrl !== previous
          }),
      previousBaseUrl,
      { timeout: 40000 },
    )
  } else {
    await expect(target.getByText('设置已保存', { exact: true })).toBeVisible({ timeout: 10000 })
  }
  await waitForRunning(target)
}

test.beforeAll(async () => {
  await resetDatabase()
  app = await launchDesktop(userData)
  page = await app.firstWindow()
  await waitForRunning(page)
})

test.afterAll(async () => {
  if (app) {
    await closeDesktop(app)
  }
  await cleanupTempDir(userData)
  const connection = await mysql.createConnection({ host, port, user, password })
  await connection.query(`DROP DATABASE IF EXISTS \`${database}\``)
  await connection.end()
})

test('切换到 MySQL 数据源：测试连接成功，保存后重启并连接到目标库', async () => {
  const before = await page.evaluate(() => window.apijson.server.getStatus().then((status) => status.baseUrl))
  await switchRoute(page, '#/settings')
  await page.waitForSelector('text=数据源', { timeout: 10000 })
  await fillMysqlForm(page, false)
  await testConnectionAndSave(page, before)
  const info = await page.evaluate(() => window.apijson.admin.call('server.info'))
  expect(info).toMatchObject({ dbType: 'mysql', dbName: database })
})

test('权限表缺失时请求默认拒绝，权限页可以一键初始化', async () => {
  await switchRoute(page, '#/console')
  await setRequestBody(page, '{"app_item":{"id":1}}')
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('407', { timeout: 20000 })
  const denied = await page.evaluate(async () => {
    const status = await window.apijson.server.getStatus()
    const response = await fetch(`${status.baseUrl}/get`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ app_item: { id: 1 } }),
    })
    return (await response.json()) as { msg?: string }
  })
  expect(denied.msg).toContain('权限配置不可用')

  await switchRoute(page, '#/access')
  await page.locator('button', { hasText: '初始化权限表' }).waitFor({ state: 'visible', timeout: 15000 })
  await page.locator('button', { hasText: '初始化权限表' }).click()
  await page.waitForSelector('.access-table tbody tr', { timeout: 20000 })
  const list = await page.evaluate(() => window.apijson.admin.call('access.list'))
  expect(list.rows.length).toBeGreaterThan(0)
})

test('为未配置的业务表添加权限配置后，调试台可以查询', async () => {
  const unconfigured = page.locator('.unconfigured-item').filter({ hasText: 'app_item' }).first()
  await unconfigured.waitFor({ state: 'visible', timeout: 15000 })
  await unconfigured.locator('button', { hasText: '配置' }).click()
  await page.click('button:has-text("保存")')
  await page.waitForSelector('text=已生效', { timeout: 20000 })

  await switchRoute(page, '#/console')
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
  const body = await page.evaluate(async () => {
    const status = await window.apijson.server.getStatus()
    const response = await fetch(`${status.baseUrl}/get`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ app_item: { id: 1 } }),
    })
    return (await response.json()) as { app_item: { title: string; created_at: string } }
  })
  expect(body.app_item.title).toBe('条目-一')
  expect(body.app_item.created_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
})

test('数据页可以浏览 MySQL 表的数据与结构', async () => {
  await switchRoute(page, '#/data')
  const item = page.locator('.table-item').filter({ hasText: 'app_item' }).first()
  await item.waitFor({ state: 'visible', timeout: 15000 })
  await item.click()
  await page.waitForSelector('.grid-table td:has-text("条目-一")', { timeout: 15000 })
  await page.locator('.data-tabs .el-tabs__item').filter({ hasText: '结构' }).click()
  await page.waitForSelector('.structure-view', { timeout: 10000 })
  const idRow = await page.evaluate(() => {
    const cells = Array.from(document.querySelectorAll('.structure-view td'))
    const cell = cells.find((el) => (el.textContent ?? '').trim() === 'id')
    return cell ? (cell.closest('tr')?.textContent ?? '') : ''
  })
  expect(idRow).toContain('主键')
})

test('开启 SSL 后保存并重启，服务通过加密连接继续工作', async () => {
  const before = await page.evaluate(() => window.apijson.server.getStatus().then((status) => status.baseUrl))
  await switchRoute(page, '#/settings')
  await page.waitForSelector('text=数据源', { timeout: 10000 })
  await fillMysqlForm(page, true)
  await testConnectionAndSave(page, before)
  await switchRoute(page, '#/console')
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
})
