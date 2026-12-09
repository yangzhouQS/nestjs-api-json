/**
 * 元数据服务：access 权限矩阵 + request 写预校验结构 + 假删配置
 * 对齐官方 SYSTEM_ACCESS_MAP / ACCESS_MAP / ACCESS_FAKE_DELETE_MAP / REQUEST_MAP：
 * - 双来源：代码内置系统表默认 + access 表运行时加载（60s 轮询刷新）
 * - access 表不存在时降级为内置默认（读放开、写收紧），并输出告警
 */

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { RequestMethod } from '@/core/protocol/request-method';
import { DatabaseService } from '@/modules/database/database.service';

export interface AccessEntry {
  table: string;
  alias?: string;
  roles: Record<RequestMethod, string[]>;
  fakeDelete?: { deletedKey: string; deletedValue: any };
}

export interface RequestStructure {
  INSERT?: { NECESSARY?: string[]; DISALLOW?: string[]; UNIQUE?: string[] };
  UPDATE?: { NECESSARY?: string[]; DISALLOW?: string[]; UNIQUE?: string[] };
  DELETE?: { NECESSARY?: string[]; DISALLOW?: string[] };
}

const METHOD_COLUMNS: Record<string, RequestMethod> = {
  get: RequestMethod.GET,
  head: RequestMethod.HEAD,
  gets: RequestMethod.GETS,
  heads: RequestMethod.HEADS,
  post: RequestMethod.POST,
  put: RequestMethod.PUT,
  delete: RequestMethod.DELETE,
};

const DEFAULT_READ_ROLES = ['UNKNOWN', 'LOGIN', 'CONTACT', 'CIRCLE', 'OWNER', 'ADMIN'];
const DEFAULT_LIST_ROLES = ['LOGIN', 'CONTACT', 'CIRCLE', 'OWNER', 'ADMIN'];
const DEFAULT_WRITE_ROLES = ['OWNER', 'ADMIN'];

@Injectable()
export class MetadataService implements OnModuleInit {
  private readonly logger = new Logger(MetadataService.name);
  private accessMap = new Map<string, AccessEntry>();
  private requestMap = new Map<string, RequestStructure>();
  private refreshTimer?: NodeJS.Timeout;
  private dbAvailable = false;

  constructor(private readonly databaseService: DatabaseService) {}

  async onModuleInit(): Promise<void> {
    this.loadBuiltinDefaults();
    void this.tryLoadFromDatabase();
    this.refreshTimer = setInterval(() => void this.tryLoadFromDatabase(), 60_000);
    this.refreshTimer.unref?.();
  }

  private loadBuiltinDefaults(): void {
    const systemTables = ['access', 'request', 'function', 'document', 'column', 'table'];
    for (const t of systemTables) {
      this.accessMap.set(t, this.makeEntry(t, DEFAULT_READ_ROLES, DEFAULT_LIST_ROLES, []));
    }
  }

  private makeEntry(table: string, read: string[], list: string[], write: string[]): AccessEntry {
    return {
      table,
      roles: {
        [RequestMethod.GET]: read,
        [RequestMethod.HEAD]: read,
        [RequestMethod.GETS]: list,
        [RequestMethod.HEADS]: list,
        [RequestMethod.POST]: write,
        [RequestMethod.PUT]: write,
        [RequestMethod.DELETE]: write,
        [RequestMethod.CRUD]: write,
      },
    };
  }

  /** 手动触发权限/校验结构重载（运行时管理与测试用） */
  async reload(): Promise<void> {
    await this.tryLoadFromDatabase();
  }
  private async tryLoadFromDatabase(): Promise<void> {
    try {
      const result = await this.databaseService.query('SELECT * FROM `access`', []);
      const rows = this.databaseService.normalizeRows(result);
      this.dbAvailable = true;
      const loaded = new Map<string, AccessEntry>();
      this.loadBuiltinDefaultsInto(loaded);
      for (const row of rows as any[]) {
        const entry: AccessEntry = {
          table: String(row.name ?? row.table ?? ''),
          alias: row.alias ? String(row.alias) : undefined,
          roles: {} as Record<RequestMethod, string[]>,
        };
        for (const [column, method] of Object.entries(METHOD_COLUMNS)) {
          let roles: string[] = DEFAULT_READ_ROLES;
          try {
            const parsed = typeof row[column] === 'string' ? JSON.parse(row[column]) : row[column];
            roles = Array.isArray(parsed) ? parsed.map(String) : roles;
          } catch {
            // 保底默认
          }
          entry.roles[method] = roles;
        }
        if (row.fake_delete) {
          try {
            const fd = typeof row.fake_delete === 'string' ? JSON.parse(row.fake_delete) : row.fake_delete;
            if (fd && fd.deletedKey) {
              entry.fakeDelete = { deletedKey: String(fd.deletedKey), deletedValue: fd.deletedValue ?? 1 };
            }
          } catch {
            // 假删配置损坏则忽略
          }
        }
        if (entry.table) {
          loaded.set(entry.table, entry);
          if (entry.alias) {
            loaded.set(entry.alias, entry);
          }
        }
      }
      this.accessMap = loaded;
      await this.tryLoadRequestTable();
    } catch {
      if (this.dbAvailable || this.accessMap.size <= 6) {
        this.logger.warn('access 表不存在或不可访问，权限校验使用内置默认（读放开/写仅 OWNER,ADMIN）');
        this.dbAvailable = false;
      }
    }
  }

  private loadBuiltinDefaultsInto(target: Map<string, AccessEntry>): void {
    const systemTables = ['access', 'request', 'function', 'document', 'column', 'table'];
    for (const t of systemTables) {
      target.set(t, this.makeEntry(t, DEFAULT_READ_ROLES, DEFAULT_LIST_ROLES, []));
    }
  }

  private async tryLoadRequestTable(): Promise<void> {
    try {
      const result = await this.databaseService.query('SELECT `table`, `structure` FROM `request`', []);
      const rows = this.databaseService.normalizeRows(result);
      for (const row of rows) {
        try {
          const structure = typeof row.structure === 'string' ? JSON.parse(row.structure) : row.structure;
          this.requestMap.set(String(row.table), structure as RequestStructure);
        } catch {
          // 单条损坏跳过
        }
      }
    } catch {
      this.requestMap.clear();
    }
  }

  getAccessEntry(table: string): AccessEntry | undefined {
    return this.accessMap.get(table);
  }

  getAllowedRoles(table: string, method: RequestMethod): string[] {
    return this.accessMap.get(table)?.roles[method] ?? [];
  }
  getFakeDeleteConfig(table: string): AccessEntry['fakeDelete'] {
    return this.accessMap.get(table)?.fakeDelete;
  }

  getRequestStructure(table: string): RequestStructure | undefined {
    return this.requestMap.get(table);
  }

  /** 列出全部权限配置（管理端调试用） */
  listAccessEntries(): AccessEntry[] {
    const seen = new Set<string>();
    const list: AccessEntry[] = [];
    for (const entry of this.accessMap.values()) {
      if (!seen.has(entry.table)) {
        seen.add(entry.table);
        list.push(entry);
      }
    }
    return list;
  }

  onModuleDestroy(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
    }
  }
}
