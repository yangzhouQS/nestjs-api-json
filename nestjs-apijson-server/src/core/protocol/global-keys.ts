/**
 * APIJSON 全局键提取与逐表继承
 * 对齐 java-APIJSON AbstractParser.parseResponse L531-608：
 * 全局键从顶层提取并移除，逐表解析时 putIfAbsent 继承（表内显式声明优先）
 */

export interface GlobalKeys {
  role?: string;
  database?: string;
  datasource?: string;
  schema?: string;
  explain?: boolean;
  cache?: string;
  method?: string;
  tag?: string;
  version?: string;
  format?: boolean;
}

const GLOBAL_DIRECTIVE_MAP: Record<string, keyof GlobalKeys> = {
  '@role': 'role',
  '@database': 'database',
  '@datasource': 'datasource',
  '@schema': 'schema',
  '@explain': 'explain',
  '@cache': 'cache',
  '@method': 'method',
  tag: 'tag',
  version: 'version',
  format: 'format',
};

export const GLOBAL_KEY_NAMES = Object.keys(GLOBAL_DIRECTIVE_MAP);

export function extractGlobalKeys(request: Record<string, any>): GlobalKeys {
  const globals: GlobalKeys = {};
  for (const [key, field] of Object.entries(GLOBAL_DIRECTIVE_MAP)) {
    if (request[key] !== undefined && request[key] !== null) {
      let value = request[key];
      if (field === 'explain') {
        value = value === true || value === 'true';
      } else if (field === 'format') {
        value = value === true || value === 'true';
      } else {
        value = String(value);
      }
      (globals as any)[field] = value;
      delete request[key];
    }
  }
  return globals;
}

/** 表对象继承全局键：表内未显式声明时写入（putIfAbsent 语义） */
export function inheritGlobalKeys(tableObject: Record<string, any>, globals: GlobalKeys): void {
  for (const [key, field] of Object.entries(GLOBAL_DIRECTIVE_MAP)) {
    if (field === 'tag' || field === 'version' || field === 'format') {
      continue;
    }
    const value = (globals as any)[field];
    if (value !== undefined && tableObject[key] === undefined) {
      tableObject[key] = value;
    }
  }
}

export const VALID_ROLES = ['UNKNOWN', 'LOGIN', 'CONTACT', 'CIRCLE', 'OWNER', 'ADMIN'] as const;
export type RoleName = (typeof VALID_ROLES)[number];

const ROLE_LEVELS: Record<string, number> = {
  UNKNOWN: 0,
  LOGIN: 1,
  CONTACT: 2,
  CIRCLE: 3,
  OWNER: 4,
  ADMIN: 5,
};

export function isValidRole(role: string): role is RoleName {
  return (VALID_ROLES as readonly string[]).includes(role);
}

export function isRoleAtLeast(role: string, min: string): boolean {
  return (ROLE_LEVELS[role] ?? -1) >= (ROLE_LEVELS[min] ?? -1);
}
