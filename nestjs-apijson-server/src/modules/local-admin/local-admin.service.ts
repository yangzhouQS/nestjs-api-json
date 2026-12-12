/**
 * 本地管理通道服务：唯一的进程内入口 call(method, params) 分发到各私有处理方法
 * - 13 个管理方法按桌面端契约实现（见 local-admin.types.ts）
 * - 不经过 HTTP 与权限矩阵，供桌面端在权限配置损坏时仍可恢复
 * - 参数校验 fail-fast：表名白名单正则 + 存在性校验，非法抛 INVALID_PARAMS
 */

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { DatabaseService } from '@/modules/database/database.service';
import { MetadataService } from '@/modules/metadata/metadata.service';
import { CacheService } from '@/modules/cache/cache.service';
import { testConnectionWith } from '@/modules/database/connection-checker';
import { SQLITE_SCHEMA_STATEMENTS, ACCESS_ROWS, REQUEST_ROWS } from '@/modules/database/sqlite-seeder';
import { VALID_ROLES } from '@/core/protocol/global-keys';
import {
  ADMIN_ERROR_CODE,
  ADMIN_METHOD,
  ACCESS_TABLE_MISSING_MESSAGE,
  AccessRow,
  AccessListResult,
  AccessSaveParams,
  AccessSaveResult,
  CacheFlushResult,
  CacheStatsResult,
  ConnectionTestResult,
  DataPageParams,
  DataPageResult,
  InitSchemaResult,
  IssueTokenParams,
  IssueTokenResult,
  LocalAdminError,
  ResetDefaultsResult,
  ServerInfoInjection,
  ServerInfoResult,
  ShutdownResult,
  TableSchemaResult,
  TablesListResult,
} from './local-admin.types';

/** 表名白名单：与契约一致 */
const TABLE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** access 表 7 个角色列 */
const ROLE_COLUMNS = ['get', 'head', 'gets', 'heads', 'post', 'put', 'delete'] as const;

/** MySQL access 建表语句（对齐 sql/align-official.sql 13-29 行） */
const MYSQL_ACCESS_DDL = `CREATE TABLE IF NOT EXISTS \`access\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`debug\` tinyint(1) NOT NULL DEFAULT 0 COMMENT '是否调试',
  \`name\` varchar(50) NOT NULL COMMENT '表名，必须与数据库表名一致',
  \`alias\` varchar(50) DEFAULT NULL COMMENT '外部调用的表别名',
  \`get\` varchar(500) NOT NULL DEFAULT '["UNKNOWN", "LOGIN", "CONTACT", "CIRCLE", "OWNER", "ADMIN"]' COMMENT '允许 get 的角色',
  \`head\` varchar(500) NOT NULL DEFAULT '["UNKNOWN", "LOGIN", "CONTACT", "CIRCLE", "OWNER", "ADMIN"]' COMMENT '允许 head 的角色',
  \`gets\` varchar(500) NOT NULL DEFAULT '["LOGIN", "CONTACT", "CIRCLE", "OWNER", "ADMIN"]' COMMENT '允许 gets 的角色',
  \`heads\` varchar(500) NOT NULL DEFAULT '["LOGIN", "CONTACT", "CIRCLE", "OWNER", "ADMIN"]' COMMENT '允许 heads 的角色',
  \`post\` varchar(500) NOT NULL DEFAULT '["OWNER", "ADMIN"]' COMMENT '允许 post 的角色',
  \`put\` varchar(500) NOT NULL DEFAULT '["OWNER", "ADMIN"]' COMMENT '允许 put 的角色',
  \`delete\` varchar(500) NOT NULL DEFAULT '["OWNER", "ADMIN"]' COMMENT '允许 delete 的角色',
  \`fake_delete\` varchar(500) DEFAULT NULL COMMENT '假删配置 JSON {"deletedKey":"deleted","deletedValue":1}',
  \`date\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_access_name\` (\`name\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='APIJSON 权限配置表（对齐官方 sys_Access）'`;

/** MySQL request 建表语句（对齐本项目 SQLite 版 request 结构） */
const MYSQL_REQUEST_DDL = `CREATE TABLE IF NOT EXISTS \`request\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`debug\` tinyint(1) NOT NULL DEFAULT 0,
  \`table\` varchar(50) NOT NULL,
  \`structure\` text,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_request_table\` (\`table\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='APIJSON 写操作预校验表'`;

@Injectable()
export class LocalAdminService {
  private serverInfo: ServerInfoInjection | null = null;
  private shutdownHandler: (() => void | Promise<void>) | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly metadata: MetadataService,
    private readonly cache: CacheService,
    private readonly jwt: JwtService,
    private readonly configService: ConfigService,
  ) {}

  /** 启动函数注入 baseUrl/port/startedAt（server.info 返回用） */
  setServerInfo(info: ServerInfoInjection): void {
    this.serverInfo = info;
  }

  /** 注册停机回调（server.shutdown 触发，不阻塞应答） */
  setShutdownHandler(handler: () => void | Promise<void>): void {
    this.shutdownHandler = handler;
  }

  /** 唯一入口：按方法名分发，未知方法抛 UNKNOWN_METHOD */
  async call(method: string, params?: unknown): Promise<unknown> {
    switch (method) {
      case ADMIN_METHOD.SERVER_INFO:
        return this.handleServerInfo();
      case ADMIN_METHOD.SERVER_SHUTDOWN:
        return this.handleShutdown();
      case ADMIN_METHOD.DB_TEST_CONNECTION:
        return this.handleTestConnection(params);
      case ADMIN_METHOD.ACCESS_LIST:
        return this.handleAccessList();
      case ADMIN_METHOD.ACCESS_SAVE:
        return this.handleAccessSave(params);
      case ADMIN_METHOD.ACCESS_RESET_DEFAULTS:
        return this.handleResetDefaults();
      case ADMIN_METHOD.TABLES_LIST:
        return this.handleTablesList();
      case ADMIN_METHOD.TABLES_SCHEMA:
        return this.handleTablesSchema(params);
      case ADMIN_METHOD.DATA_PAGE:
        return this.handleDataPage(params);
      case ADMIN_METHOD.AUTH_ISSUE_TOKEN:
        return this.handleIssueToken(params);
      case ADMIN_METHOD.CACHE_STATS:
        return this.handleCacheStats();
      case ADMIN_METHOD.CACHE_FLUSH:
        return this.handleCacheFlush();
      case ADMIN_METHOD.SYSTEM_INIT_SCHEMA:
        return this.handleInitSchema();
      default:
        throw new LocalAdminError(ADMIN_ERROR_CODE.UNKNOWN_METHOD, `未知管理方法: ${String(method)}`);
    }
  }

  /** server.info：服务地址与当前数据源概览 */
  private async handleServerInfo(): Promise<ServerInfoResult> {
    const dbConfig = this.configService.get<Record<string, any>>('database') ?? {};
    const dbType = this.database.getDatabaseType();
    const dbName = dbType === 'sqlite'
      ? String(dbConfig.storage || dbConfig.database || ':memory:')
      : String(dbConfig.database ?? '');
    return {
      baseUrl: this.serverInfo?.baseUrl ?? '',
      port: this.serverInfo?.port ?? 0,
      dbType,
      dbName,
      dbVersion: await this.database.getDatabaseVersion(),
      startedAt: this.serverInfo?.startedAt ?? 0,
    };
  }

  /** server.shutdown：应答 ok 后触发停机回调（不等待关闭完成） */
  private async handleShutdown(): Promise<ShutdownResult> {
    if (this.shutdownHandler) {
      void Promise.resolve(this.shutdownHandler()).catch(() => undefined);
    }
    return { ok: true };
  }

  /** db.testConnection：参数校验后委托独立探测函数 testConnectionWith */
  private async handleTestConnection(params: unknown): Promise<ConnectionTestResult> {
    const config = this.requireObject(params);
    if (config.type !== 'sqlite' && config.type !== 'mysql') {
      throw this.invalidParams('连接配置 type 必须是 sqlite 或 mysql');
    }
    if (config.type === 'sqlite' && (typeof config.storage !== 'string' || config.storage.trim() === '')) {
      throw this.invalidParams('SQLite 连接配置缺少 storage');
    }
    if (config.type === 'mysql') {
      if (typeof config.host !== 'string' || config.host === '') {
        throw this.invalidParams('MySQL 连接配置缺少 host');
      }
      if (typeof config.database !== 'string' || config.database === '') {
        throw this.invalidParams('MySQL 连接配置缺少 database');
      }
      if (config.port !== undefined && !Number.isInteger(config.port)) {
        throw this.invalidParams('MySQL 连接配置 port 必须是整数');
      }
    }
    return testConnectionWith(config);
  }

  /** access.list：全量权限行 + 未配置表名 */
  private async handleAccessList(): Promise<AccessListResult> {
    await this.ensureAccessTable();
    const result = await this.database.query('SELECT * FROM `access`', []);
    const rows = this.database.normalizeRows(result) as any[];
    const mapped: AccessRow[] = rows.map((row) => this.mapAccessRow(row));
    const configured = new Set<string>();
    for (const row of mapped) {
      configured.add(row.name);
      if (row.alias) {
        configured.add(row.alias);
      }
    }
    const tables = await this.database.getTables();
    const unconfiguredTables = tables.filter(
      (table) => !table.startsWith('sqlite_') && !configured.has(table),
    );
    return { rows: mapped, unconfiguredTables };
  }

  /** access.save：逐行校验后在单事务内 upsert/remove，提交后重载权限 */
  private async handleAccessSave(params: unknown): Promise<AccessSaveResult> {
    await this.ensureAccessTable();
    const input = this.requireObject(params) as Partial<AccessSaveParams>;
    const upsert = input.upsert === undefined ? [] : input.upsert;
    const remove = input.remove === undefined ? [] : input.remove;
    if (!Array.isArray(upsert)) {
      throw this.invalidParams('upsert 必须是数组');
    }
    if (!Array.isArray(remove)) {
      throw this.invalidParams('remove 必须是数组');
    }
    for (const row of upsert) {
      this.validateAccessRow(row);
    }
    for (const name of remove) {
      if (typeof name !== 'string' || !TABLE_NAME_RE.test(name)) {
        throw this.invalidParams(`remove 中的表名不合法: ${JSON.stringify(name)}`);
      }
    }

    const existing = this.database.normalizeRows(
      await this.database.query('SELECT `id`, `name` FROM `access`', []),
    ) as any[];
    const existingNames = new Set(existing.map((row) => String(row.name)));

    const writeColumns = await this.getAccessWriteColumns();
    const queries: Array<{ sql: string; params?: any[] }> = [];
    for (const row of upsert as AccessRow[]) {
      const values = this.buildAccessValues(row, writeColumns);
      if (row.id !== undefined) {
        queries.push({ sql: this.buildAccessUpdateSql(writeColumns, '`id`'), params: [...values, row.id] });
      } else if (existingNames.has(row.name)) {
        queries.push({ sql: this.buildAccessUpdateSql(writeColumns, '`name`'), params: [...values, row.name] });
      } else {
        queries.push({ sql: this.buildAccessInsertSql(writeColumns), params: values });
      }
    }
    for (const name of remove) {
      queries.push({ sql: 'DELETE FROM `access` WHERE `name` = ?', params: [name] });
    }

    await this.database.executeTransaction(queries);
    await this.metadata.reload();
    return { ok: true, appliedAt: Date.now() };
  }

  /** access.resetDefaults：清空 access/request 并写回种子默认数据（SQLite/MySQL 通用） */
  private async handleResetDefaults(): Promise<ResetDefaultsResult> {
    await this.ensureAccessTable();
    await this.executeSystemTableDefaults(['access', 'request']);
    await this.metadata.reload();
    return { ok: true };
  }

  /** tables.list：表名与行数（行数查询失败记 null） */
  private async handleTablesList(): Promise<TablesListResult> {
    const tables = await this.database.getTables();
    const list: Array<{ name: string; rowCount: number | null }> = [];
    for (const table of tables) {
      let rowCount: number | null = null;
      try {
        const result = await this.database.query(`SELECT COUNT(*) AS cnt FROM \`${table}\``, []);
        const rows = this.database.normalizeRows(result) as any[];
        rowCount = Number(rows?.[0]?.cnt ?? 0);
      } catch {
        rowCount = null;
      }
      list.push({ name: table, rowCount });
    }
    return { tables: list };
  }

  /** tables.schema：列三布尔 + 索引（SQLite 源自 PRAGMA，MySQL 用 SHOW INDEX FROM） */
  private async handleTablesSchema(params: unknown): Promise<TableSchemaResult> {
    const table = await this.requireTableName(params);
    const raw = await this.database.getTableSchema(table);
    const columns = (raw.columns ?? []).map((col: any) => ({
      name: String(col.name),
      type: String(col.type ?? ''),
      primaryKey: !!col.primaryKey,
      autoIncrement: !!col.autoIncrement,
      nullable: !!col.nullable,
    }));
    const indexes = await this.loadTableIndexes(table, raw.indexes ?? []);
    return { columns, indexes };
  }

  /** data.page：主键升序分页（无单列主键按自然顺序），行值原样返回 */
  private async handleDataPage(params: unknown): Promise<DataPageResult> {
    const input = this.requireObject(params) as Partial<DataPageParams>;
    const table = await this.requireTableName(input);
    const page = input.page;
    const pageSize = input.pageSize;
    if (!Number.isInteger(page) || (page as number) < 1) {
      throw this.invalidParams('page 必须是大于等于 1 的整数');
    }
    if (!Number.isInteger(pageSize) || (pageSize as number) < 1 || (pageSize as number) > 200) {
      throw this.invalidParams('pageSize 必须在 1 到 200 之间');
    }

    const countResult = await this.database.query(`SELECT COUNT(*) AS cnt FROM \`${table}\``, []);
    const total = Number((this.database.normalizeRows(countResult) as any[])?.[0]?.cnt ?? 0);

    const schema = await this.database.getTableSchema(table);
    const pkColumns = (schema.columns ?? []).filter((col: any) => col.primaryKey);
    const orderClause = pkColumns.length === 1 ? ` ORDER BY \`${pkColumns[0].name}\`` : '';
    const dataResult = await this.database.query(
      `SELECT * FROM \`${table}\`${orderClause} LIMIT ? OFFSET ?`,
      [pageSize, ((page as number) - 1) * (pageSize as number)],
    );
    const rows = this.database.normalizeRows(dataResult) as Record<string, unknown>[];
    return { rows, total, page: page as number, pageSize: pageSize as number };
  }

  /** auth.issueToken：与守卫同一 JwtService 签发，返回令牌与过期毫秒时间戳 */
  private handleIssueToken(params: unknown): IssueTokenResult {
    const input = this.requireObject(params) as Partial<IssueTokenParams>;
    const { role } = input;
    if (typeof role !== 'string' || !(VALID_ROLES as readonly string[]).includes(role)) {
      throw this.invalidParams(`角色必须是 ${VALID_ROLES.join('/')} 之一`);
    }
    let id = 0;
    if (input.id !== undefined) {
      if (typeof input.id !== 'number' || !Number.isInteger(input.id) || input.id <= 0) {
        throw this.invalidParams('id 必须是正整数或省略');
      }
      id = input.id;
    }
    const token = this.jwt.sign({ sub: id, role });
    const payload = this.jwt.decode(token) as Record<string, any> | null;
    const expiresAt = typeof payload?.exp === 'number' ? payload.exp * 1000 : Date.now();
    return { token, expiresAt };
  }

  /** cache.stats：条目数与命中/未命中计数 */
  private async handleCacheStats(): Promise<CacheStatsResult> {
    const stats = await this.cache.getStats();
    return {
      entries: Number(stats?.size ?? 0),
      hits: Number(stats?.hits ?? 0),
      misses: Number(stats?.misses ?? 0),
    };
  }

  /** cache.flush：清除全部缓存，removed 为清除前条目数 */
  private async handleCacheFlush(): Promise<CacheFlushResult> {
    const removed = (await this.cache.keys()).length;
    await this.cache.flush();
    return { removed };
  }

  /** system.initSchema：按方言补建 access/request 并在空表时写入默认数据 */
  private async handleInitSchema(): Promise<InitSchemaResult> {
    const created: string[] = [];
    const seeded: string[] = [];
    const tables = await this.database.getTables();

    for (const target of ['access', 'request'] as const) {
      if (!tables.includes(target)) {
        const ddl = this.database.getDatabaseType() === 'mysql'
          ? (target === 'access' ? MYSQL_ACCESS_DDL : MYSQL_REQUEST_DDL)
          : findSqliteDdl(target);
        await this.database.query(ddl, []);
        created.push(target);
      }
      const countResult = await this.database.query(`SELECT COUNT(*) AS cnt FROM \`${target}\``, []);
      const cnt = Number((this.database.normalizeRows(countResult) as any[])?.[0]?.cnt ?? 0);
      if (cnt === 0) {
        await this.executeSystemTableDefaults([target]);
        seeded.push(target);
      }
    }

    await this.metadata.reload();
    return { created, seeded };
  }

  // ---------- 私有辅助 ----------

  /** 索引信息：SQLite 映射 PRAGMA index_list/index_info 结果；MySQL 走 SHOW INDEX FROM */
  private async loadTableIndexes(table: string, fallback: any[]): Promise<Array<{ name: string; columns: string[]; unique: boolean }>> {
    if (this.database.getDatabaseType() !== 'mysql') {
      return (fallback ?? []).map((idx: any) => ({
        name: String(idx.name),
        columns: (idx.columns ?? []).map((col: any) => String(col.columnName)),
        unique: !!idx.unique,
      }));
    }
    try {
      const result = await this.database.query(`SHOW INDEX FROM \`${table}\``, []);
      const rows = this.database.normalizeRows(result) as any[];
      const grouped = new Map<string, any[]>();
      for (const row of rows) {
        const key = String(row.Key_name);
        if (!grouped.has(key)) {
          grouped.set(key, []);
        }
        grouped.get(key)!.push(row);
      }
      return Array.from(grouped.entries()).map(([name, group]) => ({
        name,
        columns: group
          .slice()
          .sort((a, b) => Number(a.Seq_in_index) - Number(b.Seq_in_index))
          .map((row) => String(row.Column_name)),
        unique: Number(group[0]?.Non_unique) === 0,
      }));
    } catch {
      return (fallback ?? []).map((idx: any) => ({
        name: String(idx.name),
        columns: (idx.columns ?? []).map((col: any) => String(col.columnName)),
        unique: !!idx.unique,
      }));
    }
  }

  /** access 表存在性守卫：不存在抛 ACCESS_TABLE_MISSING */
  private async ensureAccessTable(): Promise<void> {
    const tables = await this.database.getTables();
    if (!tables.includes('access')) {
      throw new LocalAdminError(ADMIN_ERROR_CODE.ACCESS_TABLE_MISSING, ACCESS_TABLE_MISSING_MESSAGE);
    }
  }

  /** 把 access 表原始行映射为契约 AccessRow（角色列 JSON 解析失败按空数组） */
  private mapAccessRow(row: any): AccessRow {
    const parseRoles = (raw: any): string[] => {
      if (raw === null || raw === undefined) {
        return [];
      }
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return Array.isArray(parsed) ? parsed.map(String) : [];
      } catch {
        return [];
      }
    };
    const parseFakeDelete = (raw: any): AccessRow['fakeDelete'] => {
      if (raw === null || raw === undefined) {
        return null;
      }
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (parsed && typeof parsed.deletedKey === 'string') {
          return { deletedKey: parsed.deletedKey, deletedValue: Number(parsed.deletedValue ?? 1) };
        }
        return null;
      } catch {
        return null;
      }
    };
    const mapped: Partial<AccessRow> = {
      id: row.id !== undefined && row.id !== null ? Number(row.id) : undefined,
      name: String(row.name ?? ''),
      alias: row.alias !== undefined && row.alias !== null ? String(row.alias) : undefined,
      fakeDelete: parseFakeDelete(row.fake_delete),
    };
    for (const column of ROLE_COLUMNS) {
      (mapped as Record<string, unknown>)[column] = parseRoles(row[column]);
    }
    return mapped as AccessRow;
  }

  /** 逐行校验 upsert 行：表名/别名正则、角色值、fakeDelete 形状 */
  private validateAccessRow(row: unknown): asserts row is AccessRow {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw this.invalidParams('upsert 行必须是对象');
    }
    const candidate = row as Partial<AccessRow>;
    if (typeof candidate.name !== 'string' || !TABLE_NAME_RE.test(candidate.name)) {
      throw this.invalidParams(`upsert 行的表名不合法: ${JSON.stringify(candidate.name)}`);
    }
    if (candidate.alias !== undefined && candidate.alias !== null && candidate.alias !== '') {
      if (typeof candidate.alias !== 'string' || !TABLE_NAME_RE.test(candidate.alias)) {
        throw this.invalidParams(`upsert 行的别名不合法: ${JSON.stringify(candidate.alias)}`);
      }
    }
    if (candidate.id !== undefined && (typeof candidate.id !== 'number' || !Number.isInteger(candidate.id) || candidate.id <= 0)) {
      throw this.invalidParams(`upsert 行的 id 必须是正整数: ${JSON.stringify(candidate.id)}`);
    }
    for (const column of ROLE_COLUMNS) {
      const roles = (candidate as any)[column];
      if (!Array.isArray(roles)) {
        throw this.invalidParams(`upsert 行 ${candidate.name} 的 ${column} 必须是角色数组`);
      }
      for (const role of roles) {
        if (typeof role !== 'string' || !(VALID_ROLES as readonly string[]).includes(role)) {
          throw this.invalidParams(`upsert 行 ${candidate.name} 的 ${column} 含非法角色: ${JSON.stringify(role)}`);
        }
      }
    }
    const fakeDelete = candidate.fakeDelete;
    if (fakeDelete !== undefined && fakeDelete !== null) {
      if (typeof fakeDelete !== 'object' || typeof fakeDelete.deletedKey !== 'string' || fakeDelete.deletedKey === '') {
        throw this.invalidParams(`upsert 行 ${candidate.name} 的 fakeDelete 形状不正确`);
      }
      // 标记列名会被拼进 SQL 的标识符位置，必须与表名走同一套白名单
      if (!TABLE_NAME_RE.test(fakeDelete.deletedKey)) {
        throw this.invalidParams(`upsert 行 ${candidate.name} 的 fakeDelete.deletedKey 不合法: ${JSON.stringify(fakeDelete.deletedKey)}`);
      }
      if (typeof fakeDelete.deletedValue !== 'number' || !Number.isFinite(fakeDelete.deletedValue)) {
        throw this.invalidParams(`upsert 行 ${candidate.name} 的 fakeDelete 形状不正确`);
      }
    }
  }

  /** 读取 access 表实际存在的可写列（只写存在的列，兼容缺 fake_delete 的旧表） */
  private async getAccessWriteColumns(): Promise<string[]> {
    const schema = await this.database.getTableSchema('access');
    const existing = new Set((schema.columns ?? []).map((col: any) => String(col.name)));
    return ['debug', 'name', 'alias', ...ROLE_COLUMNS, 'fake_delete'].filter((column) => existing.has(column));
  }

  /** 组装 UPDATE 语句（按 whereColumn 收尾） */
  private buildAccessUpdateSql(columns: string[], whereColumn: string): string {
    const sets = columns.map((column) => `\`${column}\` = ?`).join(', ');
    return `UPDATE \`access\` SET ${sets} WHERE ${whereColumn} = ?`;
  }

  /** 组装 INSERT 语句 */
  private buildAccessInsertSql(columns: string[]): string {
    const columnList = columns.map((column) => `\`${column}\``).join(', ');
    const placeholders = columns.map(() => '?').join(', ');
    return `INSERT INTO \`access\` (${columnList}) VALUES (${placeholders})`;
  }

  /** 按列集合生成参数值（角色列写 JSON 字符串，fake_delete 写 JSON 或 NULL） */
  private buildAccessValues(row: AccessRow, columns: string[]): any[] {
    return columns.map((column) => {
      if (column === 'debug') {
        return 0;
      }
      if (column === 'name') {
        return row.name;
      }
      if (column === 'alias') {
        return row.alias && row.alias !== '' ? row.alias : null;
      }
      if (column === 'fake_delete') {
        return row.fakeDelete ? JSON.stringify(row.fakeDelete) : null;
      }
      return JSON.stringify((row as any)[column] ?? []);
    });
  }

  /**
   * 系统表默认数据写入（参数化 INSERT，SQLite/MySQL 通用）：
   * 先清空目标表（SQLite 同时重置自增序列），再写回 ACCESS_ROWS/REQUEST_ROWS；表不存在时跳过
   */
  private async executeSystemTableDefaults(targets: Array<'access' | 'request'>): Promise<void> {
    const isSqlite = this.database.getDatabaseType() === 'sqlite';
    const tables = await this.database.getTables();
    const queries: Array<{ sql: string; params?: any[] }> = [];

    for (const target of targets) {
      if (!tables.includes(target)) {
        continue;
      }
      if (target === 'access') {
        const writeColumns = await this.getAccessWriteColumns();
        queries.push({ sql: 'DELETE FROM `access`' });
        if (isSqlite) {
          queries.push({ sql: "DELETE FROM `sqlite_sequence` WHERE name = 'access'" });
        }
        for (const seed of ACCESS_ROWS) {
          const values = writeColumns.map((column) => {
            if (column === 'debug') {
              return 0;
            }
            if (column === 'name') {
              return seed.name;
            }
            if (column === 'alias') {
              return seed.alias ?? null;
            }
            if (column === 'fake_delete') {
              return seed.fakeDelete ?? null;
            }
            if (column === 'get' || column === 'head') {
              return seed.read;
            }
            if (column === 'gets' || column === 'heads') {
              return seed.list;
            }
            return seed.write;
          });
          queries.push({ sql: this.buildAccessInsertSql(writeColumns), params: values });
        }
      } else {
        const schema = await this.database.getTableSchema('request');
        const requestColumns = new Set((schema.columns ?? []).map((col: any) => String(col.name)));
        const writeColumns = ['debug', 'table', 'structure'].filter((column) => requestColumns.has(column));
        if (writeColumns.length === 0) {
          continue;
        }
        queries.push({ sql: 'DELETE FROM `request`' });
        if (isSqlite) {
          queries.push({ sql: "DELETE FROM `sqlite_sequence` WHERE name = 'request'" });
        }
        for (const seed of REQUEST_ROWS) {
          const values = writeColumns.map((column) => {
            if (column === 'debug') {
              return 0;
            }
            if (column === 'table') {
              return seed.table;
            }
            return JSON.stringify(seed.structure);
          });
          queries.push({
            sql: `INSERT INTO \`request\` (${writeColumns.map((c) => `\`${c}\``).join(', ')}) VALUES (${writeColumns.map(() => '?').join(', ')})`,
            params: values,
          });
        }
      }
    }

    if (queries.length > 0) {
      await this.database.executeTransaction(queries);
    }
  }

  /** 参数必须是普通对象，否则抛 INVALID_PARAMS */
  private requireObject(params: unknown): Record<string, any> {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw this.invalidParams('参数必须是 JSON 对象');
    }
    return params as Record<string, any>;
  }

  /** 表名校验：入参对象须含合法 table 字段且表存在 */
  private async requireTableName(params: unknown): Promise<string> {
    const input = this.requireObject(params);
    const table = (input as Record<string, any>).table;
    if (typeof table !== 'string' || !TABLE_NAME_RE.test(table)) {
      throw this.invalidParams(`表名不合法: ${JSON.stringify(table)}`);
    }
    const tables = await this.database.getTables();
    if (!tables.includes(table)) {
      throw this.invalidParams(`表不存在: ${table}`);
    }
    return table;
  }

  private invalidParams(message: string): LocalAdminError {
    return new LocalAdminError(ADMIN_ERROR_CODE.INVALID_PARAMS, message);
  }
}

/** 从种子 DDL 集合中定位指定系统表的建表语句 */
function findSqliteDdl(table: string): string {
  const prefix = 'CREATE TABLE IF NOT EXISTS `' + table + '`';
  const ddl = SQLITE_SCHEMA_STATEMENTS.find((statement) => statement.startsWith(prefix));
  if (!ddl) {
    throw new Error(`未找到表 ${table} 的 SQLite 建表语句`);
  }
  return ddl;
}
