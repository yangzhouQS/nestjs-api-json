<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import type { AppInfo, ConnectionTestRequest } from '@shared/desktop-api'
import type { DataSourceConfig, DesktopSettings, MysqlDataSource, ServerLogLevel } from '@shared/settings'
import { defaultSettings } from '@shared/settings'
import { useServerStore } from '@renderer/stores/server-store'
import { useSettingsStore, MYSQL_PASSWORD_KEY, JWT_SECRET_KEY, isRestartRequired } from '@renderer/stores/settings-store'
import type { AppearanceTheme } from '@renderer/stores/settings-store'

const serverStore = useServerStore()
const settingsStore = useSettingsStore()

const pageError = ref('')
const appInfo = ref<AppInfo | null>(null)
const hasJwtSecret = ref(false)
const originalSettings = ref<DesktopSettings>(defaultSettings())

const dbKind = ref<'sqlite' | 'mysql'>('sqlite')
const sqliteMode = ref<'default' | 'file'>('default')
const sqlitePath = ref('')
const mysqlForm = reactive({ host: '', port: 3306, user: '', password: '', database: '', ssl: false })
const useFixedPort = ref(false)
const fixedPort = ref(8080)
const globalPrefix = ref('')
const autoStart = ref(true)
const logLevel = ref<ServerLogLevel>('debug')
const themeChoice = ref<AppearanceTheme>('system')

const saving = ref(false)
const testing = ref(false)
const choosingFile = ref(false)
const regenerating = ref(false)
const restarting = ref(false)
const openingFolder = ref(false)
const testVersion = ref('')
const testFailedMessage = ref('')
const verifiedSignature = ref('')

const mysqlFormRef = ref<FormInstance>()
const mysqlRules: FormRules = {
  host: [{ required: true, message: '请输入主机地址', trigger: 'blur' }],
  port: [{ required: true, message: '请输入端口', trigger: 'blur' }],
  user: [{ required: true, message: '请输入用户名', trigger: 'blur' }],
  database: [{ required: true, message: '请输入库名', trigger: 'blur' }],
}

const logLevelOptions: Array<{ value: ServerLogLevel; label: string }> = [
  { value: 'debug', label: '调试（debug）' },
  { value: 'log', label: '日志（log）' },
  { value: 'warn', label: '警告（warn）' },
  { value: 'error', label: '错误（error）' },
]

const mysqlSignature = (): string =>
  JSON.stringify([
    mysqlForm.host,
    mysqlForm.port,
    mysqlForm.user,
    mysqlForm.database,
    mysqlForm.ssl,
    mysqlForm.password,
  ])

const mysqlVerified = computed(
  () =>
    dbKind.value === 'mysql' &&
    verifiedSignature.value !== '' &&
    verifiedSignature.value === mysqlSignature(),
)

watch(mysqlSignature, () => {
  testVersion.value = ''
  testFailedMessage.value = ''
})

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const initForm = (settings: DesktopSettings): void => {
  const source = settings.dataSource
  if (source.type === 'sqlite') {
    dbKind.value = 'sqlite'
    sqliteMode.value = source.storage === 'default' ? 'default' : 'file'
    sqlitePath.value = source.storage === 'default' ? '' : source.storage
  } else {
    dbKind.value = 'mysql'
    sqliteMode.value = 'default'
    sqlitePath.value = ''
    mysqlForm.host = source.host
    mysqlForm.port = source.port
    mysqlForm.user = source.user
    mysqlForm.database = source.database
    mysqlForm.ssl = source.ssl
  }
  mysqlForm.password = ''
  useFixedPort.value = settings.server.port > 0
  fixedPort.value = settings.server.port > 0 ? settings.server.port : 8080
  globalPrefix.value = settings.server.globalPrefix
  autoStart.value = settings.server.autoStart
  logLevel.value = settings.server.logLevel
  themeChoice.value = settings.appearance.theme
  verifiedSignature.value = ''
  testVersion.value = ''
  testFailedMessage.value = ''
}

const buildDataSource = (): DataSourceConfig => {
  if (dbKind.value === 'sqlite') {
    return {
      type: 'sqlite',
      storage: sqliteMode.value === 'default' ? 'default' : sqlitePath.value.trim(),
    }
  }
  return {
    type: 'mysql',
    host: mysqlForm.host.trim(),
    port: mysqlForm.port,
    user: mysqlForm.user.trim(),
    database: mysqlForm.database.trim(),
    ssl: mysqlForm.ssl,
  }
}

const handleChooseSqliteFile = async (): Promise<void> => {
  if (choosingFile.value) return
  choosingFile.value = true
  pageError.value = ''
  try {
    const picked = await window.apijson.app.chooseSqliteFile(sqlitePath.value.trim() || undefined)
    if (picked) sqlitePath.value = picked
  } catch (error) {
    pageError.value = errorMessage(error)
  } finally {
    choosingFile.value = false
  }
}

const handleTestConnection = async (): Promise<void> => {
  if (testing.value) return
  if (mysqlFormRef.value) {
    try {
      await mysqlFormRef.value.validate()
    } catch {
      return
    }
  }
  testing.value = true
  pageError.value = ''
  testVersion.value = ''
  testFailedMessage.value = ''
  verifiedSignature.value = ''
  try {
    const request: ConnectionTestRequest = {
      type: 'mysql',
      host: mysqlForm.host.trim(),
      port: mysqlForm.port,
      user: mysqlForm.user.trim(),
      database: mysqlForm.database.trim(),
      ssl: mysqlForm.ssl,
      useSavedPassword: true,
    }
    if (mysqlForm.password) {
      ;(request as MysqlDataSource & { password?: string }).password = mysqlForm.password
    }
    const result = await window.apijson.admin.call('db.testConnection', request)
    if (result.ok) {
      verifiedSignature.value = mysqlSignature()
      testVersion.value = result.version ?? ''
    } else {
      testFailedMessage.value = result.message ?? '连接失败'
    }
  } catch (error) {
    testFailedMessage.value = errorMessage(error)
  } finally {
    testing.value = false
  }
}

const handleClearPassword = async (): Promise<void> => {
  pageError.value = ''
  try {
    await window.apijson.secrets.setPassword(MYSQL_PASSWORD_KEY, null)
    settingsStore.setHasMysqlPassword(false)
    ElMessage.success('已清除保存的密码')
  } catch (error) {
    pageError.value = errorMessage(error)
  }
}

const handleThemeChange = (value: AppearanceTheme): void => {
  settingsStore.applyTheme(value)
  void settingsStore.save({ appearance: { theme: value } }).catch((error: unknown) => {
    pageError.value = errorMessage(error)
  })
}

const handleRegenerateSecret = async (): Promise<void> => {
  if (regenerating.value) return
  try {
    await ElMessageBox.confirm('重新生成后，已签发的访问令牌将全部失效。确定继续？', '重新生成访问密钥', {
      type: 'warning',
      confirmButtonText: '重新生成',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  regenerating.value = true
  pageError.value = ''
  try {
    const bytes = new Uint8Array(32)
    crypto.getRandomValues(bytes)
    const secret = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    await window.apijson.secrets.setPassword(JWT_SECRET_KEY, secret)
    hasJwtSecret.value = true
    ElMessage.success('访问密钥已重新生成，旧令牌全部失效')
  } catch (error) {
    pageError.value = errorMessage(error)
  } finally {
    regenerating.value = false
  }
}

const handleOpenUserDataFolder = async (): Promise<void> => {
  if (openingFolder.value) return
  openingFolder.value = true
  pageError.value = ''
  try {
    await window.apijson.app.openUserDataFolder()
  } catch (error) {
    pageError.value = errorMessage(error)
  } finally {
    openingFolder.value = false
  }
}

const handleSave = async (): Promise<void> => {
  if (saving.value) return
  pageError.value = ''
  if (dbKind.value === 'sqlite' && sqliteMode.value === 'file' && !sqlitePath.value.trim()) {
    pageError.value = '请先选择 SQLite 数据库文件'
    return
  }
  if (dbKind.value === 'mysql') {
    if (mysqlFormRef.value) {
      try {
        await mysqlFormRef.value.validate()
      } catch {
        return
      }
    }
    if (!mysqlVerified.value) {
      pageError.value = 'MySQL 数据源需先测试连接成功才能保存'
      return
    }
  }
  saving.value = true
  try {
    if (dbKind.value === 'mysql' && mysqlForm.password) {
      await window.apijson.secrets.setPassword(MYSQL_PASSWORD_KEY, mysqlForm.password)
      settingsStore.setHasMysqlPassword(true)
    }
    const before = originalSettings.value
    const after = await settingsStore.save({
      dataSource: buildDataSource(),
      server: {
        port: useFixedPort.value ? fixedPort.value : 0,
        globalPrefix: globalPrefix.value.trim(),
        autoStart: autoStart.value,
        logLevel: logLevel.value,
      },
    })
    originalSettings.value = after
    ElMessage.success('设置已保存')
    if (isRestartRequired(before, after) && serverStore.isRunning) {
      let confirmed = false
      try {
        await ElMessageBox.confirm('修改的配置需要重启服务才能生效', '需要重启服务', {
          type: 'warning',
          confirmButtonText: '立即重启',
          cancelButtonText: '稍后',
        })
        confirmed = true
      } catch {
        confirmed = false
      }
      if (confirmed) {
        restarting.value = true
        try {
          await serverStore.restart()
          ElMessage.success('服务已重启')
        } catch (error) {
          pageError.value = errorMessage(error)
        } finally {
          restarting.value = false
        }
      }
    }
  } catch (error) {
    pageError.value = errorMessage(error)
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  void serverStore.bind().catch(() => undefined)
  window.apijson.app
    .getInfo()
    .then((info) => {
      appInfo.value = info
    })
    .catch((error: unknown) => {
      pageError.value = errorMessage(error)
    })
  window.apijson.secrets
    .hasPassword(JWT_SECRET_KEY)
    .then((value) => {
      hasJwtSecret.value = value
    })
    .catch(() => undefined)
  settingsStore
    .load()
    .then((settings) => {
      originalSettings.value = settings
      initForm(settings)
    })
    .catch((error: unknown) => {
      pageError.value = errorMessage(error)
    })
})
</script>

<template>
  <div class="page settings-page">
    <h1 class="page-title">设置</h1>
    <el-alert v-if="pageError" :title="pageError" type="error" show-icon :closable="false" />

    <el-card>
      <template #header>数据源</template>
      <el-form label-width="120px">
        <el-form-item label="类型">
          <el-radio-group v-model="dbKind">
            <el-radio-button value="sqlite">SQLite</el-radio-button>
            <el-radio-button value="mysql">MySQL</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <template v-if="dbKind === 'sqlite'">
          <el-form-item label="存储位置">
            <el-radio-group v-model="sqliteMode">
              <el-radio value="default">默认演示库</el-radio>
              <el-radio value="file">指定文件</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item v-if="sqliteMode === 'file'" label="数据库文件">
            <div class="inline-field">
              <el-input v-model="sqlitePath" placeholder="选择或输入 .db 文件路径" />
              <el-button :loading="choosingFile" @click="handleChooseSqliteFile">选择</el-button>
            </div>
          </el-form-item>
        </template>
        <template v-else>
          <el-form ref="mysqlFormRef" :model="mysqlForm" :rules="mysqlRules" label-width="120px">
            <el-form-item label="主机" prop="host">
              <el-input v-model="mysqlForm.host" placeholder="例如 127.0.0.1" />
            </el-form-item>
            <el-form-item label="端口" prop="port">
              <el-input-number v-model="mysqlForm.port" :min="1" :max="65535" />
            </el-form-item>
            <el-form-item label="用户" prop="user">
              <el-input v-model="mysqlForm.user" />
            </el-form-item>
            <el-form-item label="密码">
              <div class="inline-field">
                <el-input
                  v-model="mysqlForm.password"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="settingsStore.hasMysqlPassword ? '已保存，留空则沿用' : '输入 MySQL 密码'"
                />
                <el-button
                  v-if="settingsStore.hasMysqlPassword"
                  plain
                  type="danger"
                  @click="handleClearPassword"
                >
                  清除已保存密码
                </el-button>
              </div>
            </el-form-item>
            <el-form-item label="库名" prop="database">
              <el-input v-model="mysqlForm.database" />
            </el-form-item>
            <el-form-item label="SSL">
              <el-switch v-model="mysqlForm.ssl" />
            </el-form-item>
            <el-form-item label="连接测试">
              <div class="test-connection">
                <el-button :loading="testing" @click="handleTestConnection">测试连接</el-button>
                <el-tag v-if="mysqlVerified" type="success">
                  连接成功<template v-if="testVersion">（{{ testVersion }}）</template>
                </el-tag>
                <el-alert
                  v-else-if="testFailedMessage"
                  :title="testFailedMessage"
                  type="error"
                  show-icon
                  :closable="false"
                  class="test-failure"
                />
              </div>
            </el-form-item>
            <el-form-item>
              <span class="form-hint">切换到 MySQL 后，需测试连接成功才能保存</span>
            </el-form-item>
          </el-form>
        </template>
      </el-form>
    </el-card>

    <el-card>
      <template #header>服务</template>
      <el-form label-width="120px">
        <el-form-item label="固定端口">
          <el-switch v-model="useFixedPort" />
          <span class="form-hint">{{ useFixedPort ? '使用指定端口' : '关闭时由系统随机分配端口' }}</span>
        </el-form-item>
        <el-form-item v-if="useFixedPort" label="端口号">
          <el-input-number v-model="fixedPort" :min="1" :max="65535" />
        </el-form-item>
        <el-form-item label="全局前缀">
          <el-input v-model="globalPrefix" placeholder="留空表示无前缀" />
        </el-form-item>
        <el-form-item label="自动启动">
          <el-switch v-model="autoStart" />
          <span class="form-hint">应用启动时自动开始服务</span>
        </el-form-item>
        <el-form-item label="日志级别">
          <el-select v-model="logLevel" class="log-level-select">
            <el-option v-for="option in logLevelOptions" :key="option.value" :label="option.label" :value="option.value" />
          </el-select>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card>
      <template #header>外观</template>
      <el-form label-width="120px">
        <el-form-item label="主题">
          <el-radio-group v-model="themeChoice" @change="handleThemeChange">
            <el-radio-button value="system">跟随系统</el-radio-button>
            <el-radio-button value="light">浅色</el-radio-button>
            <el-radio-button value="dark">深色</el-radio-button>
          </el-radio-group>
          <span class="form-hint">改动立即生效</span>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card>
      <template #header>安全</template>
      <el-form label-width="120px">
        <el-form-item label="访问密钥">
          <div class="inline-field">
            <el-tag :type="hasJwtSecret ? 'success' : 'info'">{{ hasJwtSecret ? '已生成' : '未生成' }}</el-tag>
            <el-button type="danger" plain :loading="regenerating" @click="handleRegenerateSecret">
              重新生成
            </el-button>
          </div>
          <span class="form-hint">重新生成后旧令牌全部失效</span>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card>
      <template #header>存储</template>
      <el-form label-width="120px">
        <el-form-item label="数据目录">
          <div class="inline-field">
            <span class="mono-text storage-path">{{ appInfo?.userDataDir ?? '获取中' }}</span>
            <el-button :loading="openingFolder" @click="handleOpenUserDataFolder">打开目录</el-button>
          </div>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card>
      <template #header>关于</template>
      <el-descriptions :column="1" border>
        <el-descriptions-item label="应用">APIJSON 桌面版</el-descriptions-item>
        <el-descriptions-item label="版本">{{ appInfo?.version ?? '获取中' }}</el-descriptions-item>
        <el-descriptions-item label="平台">{{ appInfo?.platform ?? '获取中' }}</el-descriptions-item>
      </el-descriptions>
    </el-card>

    <div class="settings-actions">
      <el-button type="primary" :loading="saving" @click="handleSave">保存</el-button>
    </div>
  </div>
</template>

<style scoped>
.settings-actions {
  display: flex;
  justify-content: flex-end;
}

.form-hint {
  color: var(--app-text-secondary);
  font-size: 12px;
}

.inline-field {
  display: flex;
  align-items: center;
  gap: 8px;
}

.storage-path {
  color: var(--app-text-secondary);
  word-break: break-all;
}

.test-connection {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.test-failure {
  flex: 1 1 240px;
}

.log-level-select {
  width: 200px;
}
</style>
