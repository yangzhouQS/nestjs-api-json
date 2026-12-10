import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultSettings } from '@shared/settings'
import {
  JWT_SECRET_KEY,
  MYSQL_PASSWORD_KEY,
  normalizeSettings,
  SettingsStore,
  type SecretCipher,
} from './settings-store'

class PlainCipher implements SecretCipher {
  isAvailable(): boolean {
    return true
  }

  encrypt(plainText: string): string {
    return Buffer.from(plainText, 'utf8').toString('base64')
  }

  decrypt(cipherText: string): string {
    return Buffer.from(cipherText, 'base64').toString('utf8')
  }
}

class UnavailableCipher implements SecretCipher {
  isAvailable(): boolean {
    return false
  }

  encrypt(): string {
    throw new Error('不可用')
  }

  decrypt(): null {
    return null
  }
}

const directories: string[] = []

function createStore(cipher: SecretCipher = new PlainCipher()): { store: SettingsStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'apijson-desktop-settings-'))
  directories.push(dir)
  return { store: new SettingsStore(dir, cipher), dir }
}

afterEach(() => {
  while (directories.length) {
    const dir = directories.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('设置存储', () => {
  it('没有配置文件时返回默认值', () => {
    const { store } = createStore()
    expect(store.getSettings()).toEqual(defaultSettings())
  })

  it('保存后能从磁盘读回，重新创建实例也能读到', () => {
    const { store, dir } = createStore()
    store.saveSettings({
      dataSource: { type: 'mysql', host: '10.0.0.1', port: 3307, user: 'root', database: 'demo', ssl: true },
    })
    const reloaded = new SettingsStore(dir, new PlainCipher()).getSettings()
    expect(reloaded.dataSource).toEqual({
      type: 'mysql',
      host: '10.0.0.1',
      port: 3307,
      user: 'root',
      database: 'demo',
      ssl: true,
    })
    expect(reloaded.schemaVersion).toBe(1)
  })

  it('局部更新只覆盖给出的字段，嵌套对象逐字段合并', () => {
    const { store } = createStore()
    const next = store.saveSettings({ server: { port: 3000 } })
    expect(next.server).toEqual({ port: 3000, globalPrefix: '', autoStart: true, logLevel: 'debug' })
    expect(next.appearance).toEqual({ theme: 'system' })
    expect(store.saveSettings({ appearance: { theme: 'dark' } }).appearance).toEqual({ theme: 'dark' })
  })

  it('配置文件损坏或字段非法时回退到默认值', () => {
    const { store, dir } = createStore()
    writeFileSync(join(dir, 'settings.json'), '{ 不是 JSON', 'utf8')
    expect(store.getSettings()).toEqual(defaultSettings())
    expect(
      normalizeSettings({ dataSource: { type: 'oracle' }, server: { port: -5, logLevel: 'verbose' } }),
    ).toEqual(defaultSettings())
  })

  it('密码加密保存且只能读回，置空后删除', () => {
    const { store, dir } = createStore()
    expect(store.getSecret(MYSQL_PASSWORD_KEY)).toBeNull()
    store.setSecret(MYSQL_PASSWORD_KEY, 'p@ssw0rd')
    expect(store.getSecret(MYSQL_PASSWORD_KEY)).toBe('p@ssw0rd')
    expect(store.hasSecret(MYSQL_PASSWORD_KEY)).toBe(true)
    const raw = JSON.parse(readFileSync(join(dir, 'secrets.json'), 'utf8')) as Record<string, string>
    expect(raw[MYSQL_PASSWORD_KEY]).not.toContain('p@ssw0rd')
    store.setSecret(MYSQL_PASSWORD_KEY, null)
    expect(store.hasSecret(MYSQL_PASSWORD_KEY)).toBe(false)
  })

  it('系统安全存储不可用时拒绝保存密码', () => {
    const { store } = createStore(new UnavailableCipher())
    expect(() => store.setSecret(MYSQL_PASSWORD_KEY, 'x')).toThrow('系统安全存储不可用')
  })

  it('访问密钥首次自动生成，之后保持不变且每个实例各不相同', () => {
    const first = createStore()
    const second = createStore()
    const secret = first.store.ensureJwtSecret()
    expect(secret).toMatch(/^[0-9a-f]{64}$/)
    expect(first.store.ensureJwtSecret()).toBe(secret)
    expect(second.store.ensureJwtSecret()).not.toBe(secret)
    expect(first.store.hasSecret(JWT_SECRET_KEY)).toBe(true)
  })
})
