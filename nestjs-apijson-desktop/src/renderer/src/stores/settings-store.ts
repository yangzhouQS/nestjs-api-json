import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { defaultSettings, type DesktopSettings, type SettingsPatch } from '@shared/settings'

export const MYSQL_PASSWORD_KEY = 'mysql-password'
export const JWT_SECRET_KEY = 'jwt'
export type AppearanceTheme = DesktopSettings['appearance']['theme']

export function isRestartRequired(before: DesktopSettings, after: DesktopSettings): boolean {
  if (before.dataSource.type !== after.dataSource.type) return true
  if (before.dataSource.type === 'sqlite' && after.dataSource.type === 'sqlite') {
    if (before.dataSource.storage !== after.dataSource.storage) return true
  }
  if (before.dataSource.type === 'mysql' && after.dataSource.type === 'mysql') {
    const source = before.dataSource
    const target = after.dataSource
    if (
      source.host !== target.host ||
      source.port !== target.port ||
      source.user !== target.user ||
      source.database !== target.database ||
      source.ssl !== target.ssl
    ) {
      return true
    }
  }
  return before.server.port !== after.server.port || before.server.globalPrefix !== after.server.globalPrefix
}

let mediaListenerBound = false

export const useSettingsStore = defineStore('settingsStore', () => {
  const settings = ref<DesktopSettings>(defaultSettings())
  const loaded = ref(false)
  const hasMysqlPassword = ref(false)

  const theme = computed<AppearanceTheme>(() => settings.value.appearance.theme)

  const load = async (): Promise<DesktopSettings> => {
    const [value, savedPassword] = await Promise.all([
      window.apijson.settings.get(),
      window.apijson.secrets.hasPassword(MYSQL_PASSWORD_KEY),
    ])
    settings.value = value
    hasMysqlPassword.value = savedPassword
    loaded.value = true
    return value
  }

  const save = async (patch: SettingsPatch): Promise<DesktopSettings> => {
    const value = await window.apijson.settings.save(patch)
    settings.value = value
    return value
  }

  const setHasMysqlPassword = (value: boolean): void => {
    hasMysqlPassword.value = value
  }

  const applyTheme = (override?: AppearanceTheme): void => {
    const mode = override ?? settings.value.appearance.theme
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const dark = mode === 'dark' || (mode === 'system' && media.matches)
    document.documentElement.classList.toggle('dark', dark)
    if (!mediaListenerBound) {
      mediaListenerBound = true
      media.addEventListener('change', () => {
        if (settings.value.appearance.theme === 'system') applyTheme()
      })
    }
  }

  return { settings, loaded, hasMysqlPassword, theme, load, save, setHasMysqlPassword, applyTheme }
})
