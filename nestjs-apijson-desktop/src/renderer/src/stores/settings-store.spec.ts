import { describe, expect, it } from 'vitest'
import { defaultSettings, type DesktopSettings, type MysqlDataSource } from '@shared/settings'
import { isRestartRequired } from '@renderer/stores/settings-store'

const mysqlSource = (overrides: Partial<MysqlDataSource> = {}): MysqlDataSource => ({
  type: 'mysql',
  host: '127.0.0.1',
  port: 3306,
  user: 'root',
  database: 'demo',
  ssl: false,
  ...overrides,
})

const withSettings = (patch: (settings: DesktopSettings) => void): DesktopSettings => {
  const settings = defaultSettings()
  patch(settings)
  return settings
}

describe('isRestartRequired', () => {
  it('数据源类型或内容变化时需要重启', () => {
    expect(isRestartRequired(defaultSettings(), withSettings((s) => (s.dataSource = mysqlSource())))).toBe(true)
    expect(
      isRestartRequired(
        defaultSettings(),
        withSettings((s) => (s.dataSource = { type: 'sqlite', storage: 'D:\\data\\apijson.db' })),
      ),
    ).toBe(true)
    expect(
      isRestartRequired(
        withSettings((s) => (s.dataSource = mysqlSource())),
        withSettings((s) => (s.dataSource = mysqlSource({ host: '192.168.1.10' }))),
      ),
    ).toBe(true)
    expect(
      isRestartRequired(
        withSettings((s) => (s.dataSource = mysqlSource())),
        withSettings((s) => (s.dataSource = mysqlSource({ port: 3307 }))),
      ),
    ).toBe(true)
    expect(
      isRestartRequired(
        withSettings((s) => (s.dataSource = mysqlSource())),
        withSettings((s) => (s.dataSource = mysqlSource({ user: 'admin' }))),
      ),
    ).toBe(true)
    expect(
      isRestartRequired(
        withSettings((s) => (s.dataSource = mysqlSource())),
        withSettings((s) => (s.dataSource = mysqlSource({ database: 'other' }))),
      ),
    ).toBe(true)
    expect(
      isRestartRequired(
        withSettings((s) => (s.dataSource = mysqlSource())),
        withSettings((s) => (s.dataSource = mysqlSource({ ssl: true }))),
      ),
    ).toBe(true)
  })

  it('端口变化时需要重启', () => {
    expect(
      isRestartRequired(
        defaultSettings(),
        withSettings((s) => (s.server.port = 8080)),
      ),
    ).toBe(true)
    expect(
      isRestartRequired(
        withSettings((s) => (s.server.port = 8080)),
        withSettings((s) => (s.server.port = 9090)),
      ),
    ).toBe(true)
  })

  it('全局前缀变化时需要重启', () => {
    expect(
      isRestartRequired(
        defaultSettings(),
        withSettings((s) => (s.server.globalPrefix = 'api')),
      ),
    ).toBe(true)
    expect(
      isRestartRequired(
        withSettings((s) => (s.server.globalPrefix = 'api')),
        withSettings((s) => (s.server.globalPrefix = 'v2')),
      ),
    ).toBe(true)
  })

  it('非启动期配置变化时不需要重启', () => {
    expect(
      isRestartRequired(
        defaultSettings(),
        withSettings((s) => {
          s.server.autoStart = false
          s.server.logLevel = 'warn'
          s.appearance.theme = 'dark'
        }),
      ),
    ).toBe(false)
    expect(
      isRestartRequired(
        withSettings((s) => (s.dataSource = mysqlSource())),
        withSettings((s) => (s.dataSource = mysqlSource())),
      ),
    ).toBe(false)
    expect(isRestartRequired(defaultSettings(), defaultSettings())).toBe(false)
  })
})
