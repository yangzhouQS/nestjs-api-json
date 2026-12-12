/**
 * 元数据服务：access 权限矩阵 + request 写预校验结构 + 假删配置
 * 对齐官方 SYSTEM_ACCESS_MAP / ACCESS_MAP / ACCESS_FAKE_DELETE_MAP / REQUEST_MAP：
 * - 唯一来源：access 表运行时加载（60s 轮询刷新），fail-closed
 * - 角色列为 []、NULL 或非法 JSON 时视为无角色允许（warn 日志）
 * - access 表不存在或不可访问时清空矩阵并标记不可用，所有请求拒绝（error 日志仅打一次）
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

const ACCESS_UNAVAILABLE_MESSAGE = '权限配置不可用：access 表不存在或不可访问';

@Injectable()
export class MetadataService implements OnModuleInit {
  private readonly logger = new Logger(MetadataService.name);
  private accessMap = new Map<string, AccessEntry>();
  private requestMap = new Map<string, RequestStructure>();
  private tableColumns = new Map<string, Set<string>>();
  private refreshTimer?: NodeJS.Timeout;
  private accessUnavailable = false;
  private accessUnavailableLogged = false;

  constructor(private readonly databaseService: DatabaseService) {}

  async onModuleInit(): Promise<void> {
    await this.tryLoadFromDatabase();
    this.refreshTimer = setInterval(() => void this.tryLoadFromDatabase(), 60_000);
    this.refreshTimer.unref?.();
  }

  /** 手动触发权限/校验结构重载（运行时管理与测试用） */
  async reload(): Promise<void> {
    await this.tryLoadFromDatabase();
  }

  /** access 表是否存在且可访问（fail-closed 判定依据） */
  isAccessUnavailable(): boolean {
    return this.accessUnavailable;
  }

  /** access 表不可用的对外提示文案 */
  get accessUnavailableMessage(): string {
    return ACCESS_UNAVAILABLE_MESSAGE;
  }

  private async tryLoadFromDatabase(): Promise<void> {
    try {
      const result = await this.databaseService.query('SELECT * FROM `access`', []);
      const rows = this.databaseService.normalizeRows(result);
      const loaded = new Map<string, AccessEntry>();
      for (const row of rows as any[]) {
        const entry: AccessEntry = {
          table: String(row.name ?? row.table ?? ''),
          alias: row.alias ? String(row.alias) : undefined,
          roles: {} as Record<RequestMethod, string[]>,
        };
        for (const [column, method] of Object.entries(METHOD_COLUMNS)) {
          entry.roles[method] = this.parseRoleColumn(row[column], entry.table, column);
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
      this.accessUnavailable = false;
      this.accessUnavailableLogged = false;
      await this.tryLoadRequestTable();
    } catch {
      // fail-closed：清空矩阵并标记不可用，恢复前所有请求拒绝
      this.accessMap = new Map();
      this.accessUnavailable = true;
      if (!this.accessUnavailableLogged) {
        this.logger.error(`${ACCESS_UNAVAILABLE_MESSAGE}，所有请求将被拒绝`);
        this.accessUnavailableLogged = true;
      }
    }
  }

  /** 角色列解析：[]、NULL、非法 JSON 或非数组一律视为无角色允许（fail-closed） */
  private parseRoleColumn(raw: any, table: string, column: string): string[] {
    if (raw === null || raw === undefined) {
      this.logger.warn(`access 表 ${table} 的 ${column} 列为 NULL，视为无角色允许`);
      return [];
    }
    let parsed: any = raw;
    if (typeof raw === 'string') {
      try {
        parsed = JSON.parse(raw);
      } catch {
        this.logger.warn(`access 表 ${table} 的 ${column} 列为非法 JSON，视为无角色允许`);
        return [];
      }
    }
    if (!Array.isArray(parsed)) {
      this.logger.warn(`access 表 ${table} 的 ${column} 列非角色数组，视为无角色允许`);
      return [];
    }
    if (parsed.length === 0) {
      this.logger.warn(`access 表 ${table} 的 ${column} 列为空数组，视为无角色允许`);
    }
    return parsed.map(String);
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

  /**
   * 表结构缓存：记录列名集合（sqlite 用 PRAGMA table_info，mysql 用 SHOW COLUMNS）。
   * 按需加载并去重并发；单表加载失败返回 undefined（调用方按"列未知"回退），不缓存失败结果
   */
  private tableColumnsLoading = new Map<string, Promise<Set<string> | undefined>>();

  async ensureTableColumns(table: string): Promise<Set<string> | undefined> {
    const cached = this.tableColumns.get(table);
    if (cached) {
      return cached;
    }
    const inFlight = this.tableColumnsLoading.get(table);
    if (inFlight) {
      return inFlight;
    }
    const promise = (async () => {
      try {
        const type = this.databaseService.getDatabaseType();
        const columnsResult = await this.databaseService.query(
          type === 'sqlite' ? `PRAGMA table_info(\`${table}\`)` : `SHOW COLUMNS FROM \`${table}\``,
          [],
        );
        const names = new Set<string>();
        for (const columnRow of this.databaseService.normalizeRows(columnsResult) as any[]) {
          const name = type === 'sqlite' ? columnRow.name : columnRow.Field;
          if (name) {
            names.add(String(name));
          }
        }
        this.tableColumns.set(table, names);
        return names;
      } catch {
        // 读取失败（如表不存在）：不缓存，调用方按"列未知"回退
        return undefined;
      } finally {
        this.tableColumnsLoading.delete(table);
      }
    })();
    this.tableColumnsLoading.set(table, promise);
    return promise;
  }

  /** 表的列名集合；尚未加载或加载失败时返回 undefined */
  getTableColumns(table: string): Set<string> | undefined {
    return this.tableColumns.get(table);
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

