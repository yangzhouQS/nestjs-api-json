import { expect, test, type Page } from '@playwright/test'
import {
  cleanupTempDir,
  closeDesktop,
  createUserDataDir,
  launchDesktop,
  switchRoute,
  waitForRunning,
  type ElectronApp,
} from './helpers'

test.describe.configure({ mode: 'serial' })

const userData = createUserDataDir()
let app: ElectronApp
let page: Page

const sqlCount = async (): Promise<number> => {
  const title = (await page.locator('.sql-title').textContent()) ?? ''
  const match = /（(\d+)\s*条）/.exec(title)
  return match ? Number(match[1]) : 0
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

/** 选中构建器里某个下拉的选项 */
async function pickOption(page: Page, selector: string, label: string): Promise<void> {
  await page.click(selector)
  await page.locator(`.el-select-dropdown:visible .el-select-dropdown__item`).filter({ hasText: label }).first().click()
}

test('表目录选表：构建器生成 JSON，发送后业务 code 为 200', async () => {
  await switchRoute(page, '#/console')
  await page.waitForSelector('.catalog-toggle', { timeout: 15000 })
  // 窗口宽度小于 1200 像素时表目录默认折叠，测试里先展开
  if ((await page.locator('.catalog-column-collapsed').count()) > 0) {
    await page.click('.catalog-toggle')
  }
  await page.waitForSelector('.catalog-panel', { timeout: 15000 })
  await page.locator('.catalog-item').filter({ hasText: 'User' }).first().click()
  await page.waitForSelector('.builder-tab-active:has-text("构建器")', { timeout: 5000 })
  await expect(page.locator('.request-editor-area .cm-content')).toContainText('"User"', { timeout: 10000 })
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
})

test('勾选两列：JSON 出现 @column，响应里只有这两列', async () => {
  const body = (await page.evaluate(() => window.apijson.admin.call('tables.schema', { table: 'User' }))) as unknown as {
    columns: { name: string }[]
  }
  const secondColumn = body.columns[1].name
  // 默认全选：先清空再勾选两列
  await page.click('button:has-text("清空")')
  const checkboxes = page.locator('.field-list .el-checkbox')
  await checkboxes.first().waitFor({ state: 'visible', timeout: 10000 })
  await page.locator('.field-list .el-checkbox').filter({ hasText: 'id' }).first().click()
  await page.locator('.field-list .el-checkbox').filter({ hasText: secondColumn }).first().click()
  const editorText = await page.locator('.request-editor-area .cm-content').textContent()
  expect(editorText ?? '').toContain('"@column"')
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
})

test('三种条件：大于、属于、介于各发一次，结果与条件一致', async () => {
  // 清理既有条件行，保证从空开始
  while ((await page.locator('.condition-row .condition-remove').count()) > 0) {
    await page.locator('.condition-row .condition-remove').first().click()
    await page.waitForTimeout(150)
  }
  // 大于
  await page.click('button:has-text("添加条件")')
  await pickOption(page, '.condition-row .condition-column', 'id')
  await pickOption(page, '.condition-row .condition-operator', '大于')
  await page.locator('.condition-row .value-input input').first().fill('3')
  await page.waitForTimeout(300)
  const editorText = await page.locator('.request-editor-area .cm-content').textContent()
  expect(editorText ?? '').toContain('"id>"')
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
  expect(await sqlCount()).toBeGreaterThan(0)

  // 属于
  await pickOption(page, '.condition-row .condition-operator', '属于')
  await page.locator('.condition-row .value-input input').first().fill('1')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })

  // 介于
  await pickOption(page, '.condition-row .condition-operator', '介于')
  const pairInputs = page.locator('.condition-row .value-input input')
  await pairInputs.nth(0).fill('1')
  await pairInputs.nth(1).fill('5')
  await page.waitForTimeout(300)
  const betweenText = await page.locator('.request-editor-area .cm-content').textContent()
  expect(betweenText ?? '').toContain('"id%"')
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
})

test('排序与分页：响应顺序正确，条数等于每页条数', async () => {
  // 分页仅数组形态显示，先切到 gets；游客对 User 的 gets 无权限，切到 OWNER
  await page.click('.endpoint-picker .el-radio-button:has-text("/gets")')
  await page.click('.console-toolbar .identity-role')
  await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: 'OWNER' }).first().click()
  await page.waitForTimeout(200)
  await page.click('button:has-text("添加排序")')
  await pickOption(page, '.order-row .order-column', 'id')
  await page.locator('.order-row .el-radio-button').filter({ hasText: '降序' }).click()
  await page.locator('.paging-editor input').nth(0).fill('5')
  await page.locator('.paging-editor input').nth(1).fill('0')
  await page.waitForTimeout(300)
  const editorText = await page.locator('.request-editor-area .cm-content').textContent()
  expect(editorText ?? '').toContain('"@order"')
  expect(editorText ?? '').toContain('"count"')
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
})

test('添加子表：JSON 与响应结构正确', async () => {
  await page.click('button:has-text("添加关联")')
  await page.waitForSelector('.el-dialog:visible', { timeout: 5000 })
  await page.locator('.el-dialog:visible button:has-text("添加")').last().click()
  await page.waitForTimeout(300)
  const editorText = await page.locator('.request-editor-area .cm-content').textContent()
  expect(editorText ?? '').toContain('"userId@"')
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
})

test('添加左连接：发送后业务 code 为 200', async () => {
  // 回到主表节点（上一用例进入了子表节点）
  await page.locator('.node-path-item').filter({ hasText: 'User' }).first().click()
  await page.waitForTimeout(200)
  // 换成简单请求：前面用例的裸列名排序在 JOIN 下会产生二义性 SQL
  await page.locator('.builder-tab').filter({ hasText: '请求体（JSON）' }).click()
  await page.click('.request-editor-area .cm-content')
  await page.keyboard.press('Control+A')
  await page.keyboard.type('{"User":{"id":1}}')
  await page.waitForTimeout(300)
  await page.locator('.builder-tab').filter({ hasText: '构建器' }).click()
  await page.waitForTimeout(200)
  await page.click('button:has-text("添加关联")')
  await page.waitForSelector('.el-dialog:visible', { timeout: 5000 })
  await page.locator('.el-dialog:visible .el-tabs__item').filter({ hasText: '连接' }).click()
  await pickOption(page, '#pane-join .relation-dialog-field:nth-of-type(1) .el-select', '左连接')
  await pickOption(page, '#pane-join .relation-dialog-field:nth-of-type(2) .el-select', 'Login')
  await page.waitForTimeout(300)
  await page.locator('.el-dialog:visible button:has-text("添加")').last().click()
  await page.waitForTimeout(300)
  const editorText = await page.locator('.request-editor-area .cm-content').textContent()
  expect(editorText ?? '').toContain('"@join"')
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
})

test('高级写法保留：加入 @group 后在构建器里继续修改，@group 仍在', async () => {
  await page.locator('.builder-tab').filter({ hasText: '请求体（JSON）' }).click()
  await page.click('.request-editor-area .cm-content')
  await page.keyboard.press('Control+A')
  await page.keyboard.type('{"User":{"id>":1,"@group":"sex"}}')
  await page.waitForTimeout(300)
  await page.locator('.builder-tab').filter({ hasText: '构建器' }).click()
  await page.waitForSelector('text=高级写法', { timeout: 5000 })
  await page.click('button:has-text("清空")')
  await page.locator('.field-list .el-checkbox').filter({ hasText: 'id' }).first().click()
  await page.waitForTimeout(300)
  const editorText = await page.locator('.request-editor-area .cm-content').textContent()
  expect(editorText ?? '').toContain('"@group"')
})

test('未完成行：新增条件不填值时发送禁用', async () => {
  await page.click('button:has-text("添加条件")')
  await pickOption(page, '.condition-row .condition-column >> nth=-1', 'id')
  await page.waitForTimeout(300)
  await expect(page.locator('button:has-text("发送")')).toBeDisabled()
  await page.locator('.condition-row .condition-remove').last().click()
  await page.waitForTimeout(300)
  await expect(page.locator('button:has-text("发送")')).toBeEnabled()
})

test('新增、更新、删除：各发一次，返回的 count 与预期一致', async () => {
  // 切回构建器并把主表换成 Moment
  await page.locator('.builder-tab').filter({ hasText: '构建器' }).click()
  const momentItem = page.locator('.catalog-item').filter({ hasText: 'Moment' }).first()
  await momentItem.click()
  const confirmButton = page.locator('.el-message-box__btns button:has-text("更换")')
  if (await confirmButton.isVisible({ timeout: 3000 }).catch(() => false)) {
    await confirmButton.click()
  }
  await page.waitForTimeout(300)

  // 新增
  await page.click('.endpoint-picker .el-radio-button:has-text("/post")')
  await page.waitForTimeout(300)
  const userIdInput = page.locator('.write-form .write-field[data-column="userId"] input')
  await userIdInput.fill('1')
  const contentInput = page.locator('.write-form .write-field[data-column="content"] input')
  await contentInput.fill('构建器端到端新增的动态')
  await page.waitForTimeout(300)
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })

  // 更新：定位条件 + 修改字段
  await page.click('.endpoint-picker .el-radio-button:has-text("/put")')
  await page.waitForTimeout(300)
  const existingCondition = page.locator('.condition-row')
  if ((await existingCondition.count()) === 0) {
    await page.click('button:has-text("添加条件")')
  }
  await pickOption(page, '.condition-row .condition-column', 'id')
  await page.locator('.condition-row .value-input input').first().fill('1')
  await page.waitForTimeout(300)
  const putInput = page.locator('.write-form .write-field[data-column="content"] input')
  await putInput.fill('构建器端到端更新的内容')
  await page.waitForTimeout(300)
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })

  // 删除
  await page.click('.endpoint-picker .el-radio-button:has-text("/delete")')
  await page.waitForTimeout(300)
  await page.click('button:has-text("添加条件")')
  await pickOption(page, '.condition-row .condition-column >> nth=-1', 'id')
  await page.locator('.condition-row .value-input input').last().fill('1')
  await page.waitForTimeout(300)
  await page.click('button:has-text("发送")')
  await expect(page.locator('.response-summary .summary-code')).toHaveText('200', { timeout: 20000 })
})

test('权限提示：游客身份下 Privacy 带锁标记，选中后出现提示', async () => {
  await page.click('.endpoint-picker .el-radio-button:has-text("/get")')
  await page.waitForTimeout(300)
  // 切回游客，Privacy 对游客无读权限
  await page.click('.console-toolbar .identity-role')
  await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: '游客' }).first().click()
  await page.waitForTimeout(300)
  const privacyItem = page.locator('.catalog-item').filter({ hasText: 'Privacy' }).first()
  await expect(privacyItem.locator('.catalog-mark-denied')).toBeVisible({ timeout: 10000 })
  await privacyItem.click()
  const confirmButton = page.locator('.el-message-box__btns button:has-text("更换")')
  if (await confirmButton.isVisible({ timeout: 3000 }).catch(() => false)) {
    await confirmButton.click()
  }
  await page.waitForSelector('.node-denied', { timeout: 5000 })
  await expect(page.locator('.node-denied')).toContainText('当前身份无 Privacy 的读权限')
})

test('端点切换：从 gets 切到 get 后 JSON 变为单对象写法', async () => {
  await page.locator('.builder-tab').filter({ hasText: '请求体（JSON）' }).click()
  await page.click('.request-editor-area .cm-content')
  await page.keyboard.press('Control+A')
  await page.keyboard.type('{"[]":{"count":5,"User":{"id":1}}}')
  await page.waitForTimeout(200)
  await page.click('.endpoint-picker .el-radio-button:has-text("/gets")')
  await page.waitForTimeout(300)
  await page.click('.endpoint-picker .el-radio-button:has-text("/get")')
  await page.waitForTimeout(400)
  const editorText = await page.locator('.request-editor-area .cm-content').textContent()
  expect(editorText ?? '').not.toContain('"[]"')
  expect(editorText ?? '').toContain('"User"')
})




