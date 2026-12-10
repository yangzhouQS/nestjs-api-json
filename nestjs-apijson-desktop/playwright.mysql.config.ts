import { defineConfig } from '@playwright/test'

// MySQL 场景端到端测试专用配置：需要真实的 MySQL（环境变量 APIJSON_E2E_MYSQL_PORT 等），
// 通过 npm run e2e:mysql 显式运行，不并入默认的 pnpm e2e。
export default defineConfig({
  testDir: 'e2e-mysql',
  timeout: 120000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results-mysql',
  use: {
    screenshot: 'only-on-failure',
  },
})
