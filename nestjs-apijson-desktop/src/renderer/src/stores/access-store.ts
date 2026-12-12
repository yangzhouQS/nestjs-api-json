import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { ACCESS_TABLE_MISSING, type AccessRow } from '@shared/admin-protocol'
import {
  ACCESS_OPERATIONS,
  buildSavePayload,
  cloneAccessRow,
  createPresetRow,
  normalizeRoles,
  presetRoles,
  rolesEqual,
  rowsEqual,
  toDraftRow,
  validateDraft,
  type AccessDraftRow,
  type AccessOperation,
  type AccessPresetId,
} from '@renderer/services/access-summary'
import { useSchemaStore } from '@renderer/stores/schema-store'

const toErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return String(error)
}

const toErrorCode = (error: unknown): string => {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return ''
}

export const useAccessStore = defineStore('accessStore', () => {
  const originalRows = ref<AccessRow[]>([])
  const rows = ref<AccessDraftRow[]>([])
  const removedNames = ref<string[]>([])
  const unconfiguredTables = ref<string[]>([])
  const loading = ref(false)
  const loaded = ref(false)
  const loadError = ref('')
  const accessTableMissing = ref(false)
  const saving = ref(false)
  const saveError = ref('')
  const validationErrors = ref<string[]>([])
  const resetting = ref(false)
  const resetError = ref('')
  const initializing = ref(false)

  const originalByName = computed(() => new Map(originalRows.value.map((row) => [row.name, row])))

  const pendingUnconfiguredTables = computed(() =>
    unconfiguredTables.value.filter((name) => !rows.value.some((row) => row.name === name)),
  )

  const isRowChanged = (row: AccessDraftRow): boolean => {
    if (row.isNew) return true
    const original = originalByName.value.get(row.name)
    if (!original) return true
    return !rowsEqual(row, original)
  }

  const dirty = computed(() => removedNames.value.length > 0 || rows.value.some((row) => isRowChanged(row)))

  const changedRows = computed(() => rows.value.filter((row) => isRowChanged(row)))

  const findRow = (name: string): AccessDraftRow | undefined => rows.value.find((row) => row.name === name)

  const load = async (): Promise<boolean> => {
    if (loading.value) return false
    loading.value = true
    loadError.value = ''
    accessTableMissing.value = false
    try {
      const result = await window.apijson.admin.call('access.list')
      originalRows.value = result.rows.map((row) => cloneAccessRow(row))
      rows.value = result.rows.map((row) => toDraftRow(row))
      unconfiguredTables.value = [...result.unconfiguredTables]
      removedNames.value = []
      validationErrors.value = []
      loaded.value = true
      return true
    } catch (error) {
      if (toErrorCode(error) === ACCESS_TABLE_MISSING) {
        accessTableMissing.value = true
      } else {
        loadError.value = toErrorMessage(error)
      }
      return false
    } finally {
      loading.value = false
    }
  }

  const setRoles = (name: string, operation: AccessOperation, roles: string[]): void => {
    const row = findRow(name)
    if (!row) return
    row[operation] = normalizeRoles(roles)
  }

  const setAlias = (name: string, alias: string): void => {
    const row = findRow(name)
    if (!row) return
    row.alias = alias
  }

  const setFakeDelete = (name: string, fakeDelete: AccessRow['fakeDelete']): void => {
    const row = findRow(name)
    if (!row) return
    row.fakeDelete = fakeDelete ? { ...fakeDelete } : null
  }

  const addRow = (name: string): void => {
    if (!name || rows.value.some((row) => row.name === name)) return
    rows.value.push({ ...toDraftRow(createPresetRow(name)), isNew: true })
  }

  const removeRow = (name: string): void => {
    const index = rows.value.findIndex((row) => row.name === name)
    if (index < 0) return
    const [row] = rows.value.splice(index, 1)
    if (row.isNew) return
    removedNames.value = [...removedNames.value, name]
  }

  const applyPreset = (preset: AccessPresetId, names?: string[]): void => {
    const targets =
      names && names.length > 0
        ? rows.value.filter((row) => names.includes(row.name))
        : rows.value.slice()
    for (const row of targets) {
      for (const operation of ACCESS_OPERATIONS) {
        row[operation] = presetRoles(preset, operation)
      }
    }
  }

  const save = async (): Promise<boolean> => {
    if (saving.value) return false
    const validation = validateDraft(rows.value)
    validationErrors.value = validation.errors
    if (!validation.ok) return false
    saving.value = true
    saveError.value = ''
    try {
      await window.apijson.admin.call(
        'access.save',
        buildSavePayload({
          rows: rows.value,
          originalRows: originalRows.value,
          removedNames: removedNames.value,
        }),
      )
      // 权限矩阵变化后清空调试台的元数据缓存（设计方案 7.3）
      useSchemaStore().invalidate()
      await load()
      return true
    } catch (error) {
      saveError.value = toErrorMessage(error)
      return false
    } finally {
      saving.value = false
    }
  }

  const resetDefaults = async (): Promise<boolean> => {
    if (resetting.value) return false
    resetting.value = true
    resetError.value = ''
    try {
      await window.apijson.admin.call('access.resetDefaults')
      // 权限矩阵变化后清空调试台的元数据缓存（设计方案 7.3）
      useSchemaStore().invalidate()
      await load()
      return true
    } catch (error) {
      resetError.value = toErrorMessage(error)
      return false
    } finally {
      resetting.value = false
    }
  }

  const initSchema = async (): Promise<boolean> => {
    if (initializing.value) return false
    initializing.value = true
    try {
      await window.apijson.admin.call('system.initSchema')
    } catch (error) {
      loadError.value = toErrorMessage(error)
      return false
    } finally {
      initializing.value = false
    }
    return load()
  }

  const discard = (): void => {
    rows.value = originalRows.value.map((row) => toDraftRow(row))
    removedNames.value = []
    validationErrors.value = []
  }

  const isCellChanged = (name: string, operation: AccessOperation): boolean => {
    const row = findRow(name)
    if (!row) return false
    if (row.isNew) return true
    const original = originalByName.value.get(name)
    if (!original) return true
    return !rolesEqual(row[operation] ?? [], original[operation] ?? [])
  }

  return {
    rows,
    unconfiguredTables,
    pendingUnconfiguredTables,
    removedNames,
    loading,
    loaded,
    loadError,
    accessTableMissing,
    saving,
    saveError,
    validationErrors,
    resetting,
    resetError,
    initializing,
    dirty,
    changedRows,
    isRowChanged,
    isCellChanged,
    load,
    setRoles,
    setAlias,
    setFakeDelete,
    addRow,
    removeRow,
    applyPreset,
    save,
    resetDefaults,
    initSchema,
    discard,
  }
})
