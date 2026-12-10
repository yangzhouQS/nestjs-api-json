import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  defaultSettings,
  SETTINGS_SCHEMA_VERSION,
  type DataSourceConfig,
  type DesktopSettings,
  type SettingsPatch,
} from '@shared/settings'

export interface SecretCipher {
  isAvailable(): boolean
  encrypt(plainText: string): string
  decrypt(cipherText: string): string | null
}

export const JWT_SECRET_KEY = 'jwt'
export const MYSQL_PASSWORD_KEY = 'mysql-password'
export const MYSQL_PASSWORD_STATE_KEY = 'mysql-password-set'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isDataSource = (value: unknown): value is DataSourceConfig => {
  if (!isRecord(value)) return false
  if (value.type === 'sqlite') return typeof value.storage === 'string'
  return (
    value.type === 'mysql' &&
    typeof value.host === 'string' &&
    typeof value.user === 'string' &&
    typeof value.database === 'string'
  )
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

function writeJson(file: string, value: unknown): void {
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(value, null, 2), 'utf8')
  renameSync(temp, file)
}

export function normalizeSettings(raw: unknown): DesktopSettings {
  const base = defaultSettings()
  if (!isRecord(raw)) return base
  const rawServer = isRecord(raw.server) ? raw.server : {}
  const rawAppearance = isRecord(raw.appearance) ? raw.appearance : {}
  const port = Number(rawServer.port)
  const dataSourcePort = Number(isRecord(raw.dataSource) ? raw.dataSource.port : NaN)
  const normalized: DesktopSettings = {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    dataSource: isDataSource(raw.dataSource) ? (raw.dataSource as DataSourceConfig) : base.dataSource,
    server: {
      port: Number.isInteger(port) && port >= 0 && port <= 65535 ? port : 0,
      globalPrefix: typeof rawServer.globalPrefix === 'string' ? rawServer.globalPrefix : '',
      autoStart: typeof rawServer.autoStart === 'boolean' ? rawServer.autoStart : true,
      logLevel: ['debug', 'log', 'warn', 'error'].includes(rawServer.logLevel as string)
        ? (rawServer.logLevel as DesktopSettings['server']['logLevel'])
        : 'debug',
    },
    appearance: {
      theme: ['system', 'light', 'dark'].includes(rawAppearance.theme as string)
        ? (rawAppearance.theme as DesktopSettings['appearance']['theme'])
        : 'system',
    },
  }
  if (normalized.dataSource.type === 'mysql') {
    normalized.dataSource.port =
      Number.isInteger(dataSourcePort) && dataSourcePort > 0 ? dataSourcePort : 3306
    normalized.dataSource.ssl = (raw.dataSource as Record<string, unknown>).ssl === true
  }
  if (normalized.dataSource.type === 'sqlite' && normalized.dataSource.storage === '') {
    normalized.dataSource = { type: 'sqlite', storage: 'default' }
  }
  return normalized
}

export function mergeSettings(base: DesktopSettings, patch: SettingsPatch): DesktopSettings {
  const merged: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (key === 'server' || key === 'appearance') {
      merged[key] = { ...(base[key] as Record<string, unknown>), ...(value as Record<string, unknown>) }
    } else {
      merged[key] = value
    }
  }
  return normalizeSettings(merged)
}

export class SettingsStore {
  private readonly settingsFile: string
  private readonly secretsFile: string

  constructor(
    readonly userDataDir: string,
    private readonly cipher: SecretCipher,
  ) {
    mkdirSync(userDataDir, { recursive: true })
    this.settingsFile = join(userDataDir, 'settings.json')
    this.secretsFile = join(userDataDir, 'secrets.json')
  }

  getSettings(): DesktopSettings {
    return normalizeSettings(readJson(this.settingsFile))
  }

  saveSettings(patch: SettingsPatch): DesktopSettings {
    const next = mergeSettings(this.getSettings(), patch)
    writeJson(this.settingsFile, next)
    return next
  }

  hasSecret(key: string): boolean {
    return typeof (readJson(this.secretsFile) as Record<string, unknown>)[key] === 'string'
  }

  setSecret(key: string, value: string | null): void {
    const secrets = { ...(readJson(this.secretsFile) as Record<string, string>) }
    if (value === null) {
      delete secrets[key]
    } else {
      if (!this.cipher.isAvailable()) {
        throw new Error('系统安全存储不可用，无法保存密码')
      }
      secrets[key] = this.cipher.encrypt(value)
    }
    writeJson(this.secretsFile, secrets)
  }

  getSecret(key: string): string | null {
    const cipherText = (readJson(this.secretsFile) as Record<string, string>)[key]
    if (!cipherText || !this.cipher.isAvailable()) return null
    return this.cipher.decrypt(cipherText)
  }

  ensureJwtSecret(): string {
    const existing = this.getSecret(JWT_SECRET_KEY)
    if (existing) return existing
    const created = randomBytes(32).toString('hex')
    this.setSecret(JWT_SECRET_KEY, created)
    return created
  }
}
