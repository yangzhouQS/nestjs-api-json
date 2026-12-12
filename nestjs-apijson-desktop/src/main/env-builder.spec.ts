import { mkdtempSync, rmSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultSettings, type DesktopSettings } from '@shared/settings'
import {
  FORK_TIME_ENV,
  buildConnectionConfig,
  buildServerEnv,
  describeDataSource,
  prepareDataSource,
  resolveSqliteStorage,
} from './env-builder'

const directories: string[] = []

const userData = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'apijson-desktop-env-'))
  directories.push(dir)
  return dir
}

afterEach(() => {
  while (directories.length) {
    const dir = directories.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('启动环境组装', () => {
  it('默认演示库位于数据目录下，预检前会创建目录', () => {
    const dir = userData()
    const storage = resolveSqliteStorage(defaultSettingsWith(), dir)
    expect(storage).toBe(join(dir, 'data', 'apijson.db'))
    expect(existsSync(join(dir, 'data'))).toBe(false)
    prepareDataSource(defaultSettingsWith(), dir)
    expect(existsSync(join(dir, 'data'))).toBe(true)
  })

  it('SQLite 数据源组装出对应的预检参数与环境变量', () => {
    const dir = userData()
    const settings = defaultSettingsWith({ type: 'sqlite', storage: join(dir, 'custom', 'demo.db') })
    expect(buildConnectionConfig(settings, dir, null)).toEqual({
      type: 'sqlite',
      storage: join(dir, 'custom', 'demo.db'),
    })
    expect(buildServerEnv(settings, dir, 'jwt-secret', null)).toEqual({
      DB_TYPE: 'sqlite',
      DB_STORAGE: join(dir, 'custom', 'demo.db'),
      DB_SQLITE_SEED: 'auto',
      IGNORE_ENV_FILE: 'true',
      JWT_SECRET: 'jwt-secret',
      CACHE_TYPE: 'memory',
      LOCAL_ADMIN: '1',
    })
  })

  it('MySQL 数据源组装连接参数，密码存在时才带上', () => {
    const dir = userData()
    const settings = defaultSettingsWith({
      type: 'mysql',
      host: '10.0.0.9',
      port: 3307,
      user: 'apijson',
      database: 'demo',
      ssl: true,
    })
    expect(buildConnectionConfig(settings, dir, null)).toEqual({
      type: 'mysql',
      host: '10.0.0.9',
      port: 3307,
      user: 'apijson',
      database: 'demo',
      ssl: true,
    })
    expect(buildConnectionConfig(settings, dir, 'secret')).toMatchObject({ password: 'secret' })
    expect(buildServerEnv(settings, dir, 'jwt-secret', 'secret')).toMatchObject({
      DB_TYPE: 'mysql',
      DB_HOST: '10.0.0.9',
      DB_PORT: '3307',
      DB_USERNAME: 'apijson',
      DB_PASSWORD: 'secret',
      DB_DATABASE: 'demo',
      DB_SSL: 'true',
    })
    const withoutSsl = defaultSettingsWith({
      type: 'mysql',
      host: '10.0.0.9',
      port: 3306,
      user: 'apijson',
      database: 'demo',
      ssl: false,
    })
    expect(buildServerEnv(withoutSsl, dir, 'jwt-secret', null).DB_SSL).toBe('false')
  })

  it('fork 时注入的变量与 start 时注入的取值一致（模块加载早于 start，两处不能漂移）', () => {
    const env = buildServerEnv(defaultSettings(), userData(), 'jwt-secret', null)
    for (const [key, value] of Object.entries(FORK_TIME_ENV)) {
      expect(env[key]).toBe(value)
    }
    expect(Object.keys(FORK_TIME_ENV).sort()).toEqual(['CACHE_TYPE', 'IGNORE_ENV_FILE', 'LOCAL_ADMIN'])
  })

  it('数据源描述用于界面展示', () => {
    const dir = userData()
    expect(describeDataSource(defaultSettingsWith())).toBe('SQLite：默认演示库')
    expect(describeDataSource(defaultSettingsWith({ type: 'sqlite', storage: join(dir, 'a.db') }))).toBe(
      `SQLite：${join(dir, 'a.db')}`,
    )
    expect(
      describeDataSource(
        defaultSettingsWith({ type: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd', ssl: false }),
      ),
    ).toBe('MySQL：h:3306/d')
  })
})

const defaultSettingsWith = (dataSource?: DesktopSettings['dataSource']): DesktopSettings =>
  dataSource ? { ...defaultSettings(), dataSource } : defaultSettings()
