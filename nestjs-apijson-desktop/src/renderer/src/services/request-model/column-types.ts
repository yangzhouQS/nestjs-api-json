/** 列类型到值控件形态的推断，以及控件值与 JSON 值的转换 */

export type ValueKind = 'number' | 'text' | 'boolean' | 'datetime' | 'date' | 'unknown'

/** 按列的类型推断控件形态；类型未知时用文本。按表内从上到下的顺序匹配，命中即止 */
export function inferValueKind(columnType: string | undefined): ValueKind {
  const upper = (columnType ?? '').toUpperCase()
  if (upper.includes('BOOL')) return 'boolean'
  if (/INT/.test(upper)) return 'number'
  if (/FLOAT|DOUBLE|REAL|DECIMAL|NUMERIC/.test(upper)) return 'number'
  if (/DATETIME|TIMESTAMP/.test(upper)) return 'datetime'
  if (/DATE/.test(upper)) return 'date'
  return 'text'
}

export interface ControlValueParse {
  ok: boolean
  /** ok 为 false 时不携带值 */
  value?: unknown
}

const DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** 把输入框的文本转成对应类型的值；非法输入返回 ok 为 false */
export function parseControlText(kind: ValueKind, text: string): ControlValueParse {
  switch (kind) {
    case 'number': {
      const trimmed = text.trim()
      if (trimmed === '') return { ok: false }
      const value = Number(trimmed)
      return Number.isFinite(value) ? { ok: true, value } : { ok: false }
    }
    case 'boolean': {
      if (text === 'true') return { ok: true, value: true }
      if (text === 'false') return { ok: true, value: false }
      return { ok: false }
    }
    case 'datetime':
      return DATETIME_PATTERN.test(text) ? { ok: true, value: text } : { ok: false }
    case 'date':
      return DATE_PATTERN.test(text) ? { ok: true, value: text } : { ok: false }
    default:
      return { ok: true, value: text }
  }
}

/** 控件值转成进入 JSON 的值 */
export function controlValueToJson(kind: ValueKind, value: unknown): unknown {
  if (kind === 'number') {
    const numeric = Number(value)
    return Number.isFinite(numeric) ? numeric : value
  }
  if (kind === 'boolean') {
    return value === true || value === 'true'
  }
  return value
}

/** JSON 里的值转回控件文本 */
export function valueToControlText(kind: ValueKind, value: unknown): string {
  if (value === null || value === undefined) return ''
  if (kind === 'boolean') return value === true ? 'true' : 'false'
  return String(value)
}
