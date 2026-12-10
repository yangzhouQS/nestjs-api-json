import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseConfig } from '@/interfaces/apijson-request.interface';
import * as mysql from 'mysql2/promise';
import { DatabaseSync } from 'node:sqlite';
import {
  executeSqliteStatement,
  openSqliteDatabase,
  runSqliteTransaction,
} from './sqlite-adapter';
import { seedSqliteDatabase, SeedMode } from './sqlite-seeder';
import { recordLog } from '@/common/logging/server-log';

/**
 * MySQL 的 insertId 是本批第一条的自增 id；对外统一成 SQLite 的“最后一条”语义，
 * 供上层换算批量插入的起始 id
 */
function toLastInsertIdHeader(header: any): any {
  const affectedRows = Number(header?.affectedRows ?? 0);
  const insertId = Number(header?.insertId ?? 0);
  if (insertId > 0 && affectedRows > 1) {
    return { ...header, insertId: insertId + affectedRows - 1 };
  }
  return header;
}

/**
 * MySQL连接池类型
 */
interface MySQLPool {
  query(sql: string, params?: any[]): Promise<[any[], any]>;
  getConnection(): Promise<mysql.PoolConnection>;
  end(): Promise<void>;
}

/**
 * 数据库服务
 * MySQL：mysql2 连接池完整实现；SQLite：node:sqlite 真实实现（含业务表自动建库）；PostgreSQL 保持模拟
 */
@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly config: DatabaseConfig;
  private connection: { type: string; config: DatabaseConfig; pool?: MySQLPool } | null = null;
  private mysqlPool: mysql.Pool | null = null;
  private sqliteDb: DatabaseSync | null = null;
  private initialized = false;

  constructor(private readonly configService: ConfigService) {
    this.config = this.configService.get<DatabaseConfig>('database')!;
  }

  /**
   * 模块初始化时初始化数据库连接
   */
  async onModuleInit(): Promise<void> {
    if (!this.initialized) {
      this.initializeConnection();
      this.initialized = true;
    }
  }

  /**
   * 模块销毁时关闭连接
   */
  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  /**
   * 获取当前数据库类型（sqlite/mysql/postgres，@cast 方言映射用）
   */
  getDatabaseType(): string {
    return this.config.type;
  }

  /**
   * 输出结构化 SQL 日志（自动附带当前请求标识），供调试台按请求关联
   */
  private recordSql(sql: string, params: any[]): void {
    recordLog({
      time: Date.now(),
      level: 'debug',
      scope: DatabaseService.name,
      message: '执行SQL语句',
      sql,
      params,
    });
  }

  /**
   * 执行查询
   */
  async query(sql: string, params: any[] = []): Promise<any> {
    this.recordSql(sql, params);

    try {
      // 根据数据库类型执行查询
      switch (this.config.type) {
        case 'mysql':
          return await this.executeMySQLQuery(sql, params);
        case 'postgres':
          return await this.executePostgresQuery(sql, params);
        case 'sqlite':
          return await this.executeSQLiteQuery(sql, params);
        default:
          throw new Error(`不支持的数据库类型: ${this.config.type}`);
      }
    } catch (error) {
      this.logger.error(`SQL语句执行失败: ${error.message}`, error.stack);
      throw error;
    }
  }

  /**
   * SELECT 查询结果归一化为行数组
   */
  normalizeRows(result: any): any[] {
    if (Array.isArray(result)) {
      return result;
    }
    if (result && Array.isArray(result.rows)) {
      return result.rows;
    }
    if (result && Array.isArray(result.data)) {
      return result.data;
    }
    return [];
  }

  /**
   * 请求级事务：fn 内的所有查询共用同一连接，任一异常整体回滚
   * 对齐官方 CRUD 事务语义（MySQL 连接事务 / SQLite 同库串行事务）
   */
  async runInTransaction<T>(fn: (txQuery: (sql: string, params?: any[]) => Promise<any>) => Promise<T>): Promise<T> {
    if (this.config.type === 'sqlite') {
      const db = this.sqliteDb;
      if (!db) {
        throw new Error('SQLite数据库未初始化');
      }
      return runSqliteTransaction(db, async () => {
        const txQuery = async (sql: string, params: any[] = []) => {
          this.recordSql(sql, params);
          return executeSqliteStatement(db, sql, params);
        };
        return fn(txQuery);
      });
    }
    if (!this.mysqlPool) {
      throw new Error('MySQL连接池未初始化');
    }
    const conn = await this.mysqlPool.getConnection();
    try {
      await conn.beginTransaction();
      const txQuery = async (sql: string, params: any[] = []) => {
        this.recordSql(sql, params);
        const [result] = await conn.query(sql, params);
        const isResultSetHeader = result && typeof result === 'object' && 'affectedRows' in result && 'insertId' in result;
        if (isResultSetHeader) {
          return toLastInsertIdHeader(result);
        }
        return { rows: Array.isArray(result) ? result : [], rowCount: Array.isArray(result) ? result.length : 0 };
      };
      const outcome = await fn(txQuery);
      await conn.commit();
      return outcome;
    } catch (error) {
      try {
        await conn.rollback();
      } catch (rollbackError) {
        this.logger.error(`事务回滚失败: ${(rollbackError as Error).message}`);
      }
      throw error;
    } finally {
      conn.release();
    }
  }

  /**
   * 获取表结构
   */
  async getTableSchema(tableName: string): Promise<any> {
    this.logger.debug(`获取表结构: ${tableName}`);

    try {
      // 根据数据库类型获取表结构
      switch (this.config.type) {
        case 'mysql':
          return await this.getMySQLTableSchema(tableName);
        case 'postgres':
          return await this.getPostgresTableSchema(tableName);
        case 'sqlite':
          return await this.getSQLiteTableSchema(tableName);
        default:
          throw new Error(`不支持的数据库类型: ${this.config.type}`);
      }
    } catch (error) {
      this.logger.error(`获取表结构失败: ${error.message}`, error.stack);
      throw error;
    }
  }

  /**
   * 获取所有表
   */
  async getTables(): Promise<string[]> {
    this.logger.debug('获取所有表');

    try {
      // 根据数据库类型获取所有表
      switch (this.config.type) {
        case 'mysql':
          return await this.getMySQLTables();
        case 'postgres':
          return await this.getPostgresTables();
        case 'sqlite':
          return await this.getSQLiteTables();
        default:
          throw new Error(`不支持的数据库类型: ${this.config.type}`);
      }
    } catch (error) {
      this.logger.error(`获取所有表失败: ${error.message}`, error.stack);
      throw error;
    }
  }

  /**
   * 测试数据库连接
   */
  async testConnection(): Promise<boolean> {
    this.logger.debug('测试数据库连接');

    try {
      switch (this.config.type) {
        case 'mysql':
          if (!this.mysqlPool) {
            throw new Error('MySQL连接池未初始化');
          }
          const connection = await this.mysqlPool.getConnection();
          await connection.ping();
          connection.release();
          return true;
        case 'postgres':
          // 模拟连接测试
          return true;
        case 'sqlite': {
          if (!this.sqliteDb) {
            throw new Error('SQLite数据库未初始化');
          }
          this.sqliteDb.prepare('SELECT 1 AS ok').get();
          return true;
        }
        default:
          throw new Error(`不支持的数据库类型: ${this.config.type}`);
      }
    } catch (error) {
      this.logger.error(`数据库连接测试失败: ${error.message}`, error.stack);
      return false;
    }
  }

  /**
   * 获取数据库版本信息
   */
  async getDatabaseVersion(): Promise<string> {
    this.logger.debug('获取数据库版本');

    try {
      switch (this.config.type) {
        case 'mysql':
          const result = await this.query('SELECT VERSION() as version');
          return result.rows[0]?.version || 'unknown';
        case 'postgres':
          return 'PostgreSQL (模拟)';
        case 'sqlite': {
          if (!this.sqliteDb) {
            throw new Error('SQLite数据库未初始化');
          }
          const row = this.sqliteDb.prepare('SELECT sqlite_version() AS version').get() as any;
          return `SQLite ${row?.version ?? 'unknown'}`;
        }
        default:
          throw new Error(`不支持的数据库类型: ${this.config.type}`);
      }
    } catch (error) {
      this.logger.error(`获取数据库版本失败: ${error.message}`, error.stack);
      return 'unknown';
    }
  }

  /**
   * 获取数据库大小信息
   */
  async getDatabaseSize(): Promise<{ database: string; size: number; unit: string }> {
    this.logger.debug('获取数据库大小');

    try {
      switch (this.config.type) {
        case 'mysql':
          const result = await this.query(
            `SELECT 
              table_schema AS database,
              ROUND(SUM(data_length + index_length) / 1024 / 1024, 2) AS size
            FROM information_schema.tables
            WHERE table_schema = DATABASE()
            GROUP BY table_schema`
          );
          return {
            database: this.config.database || 'unknown',
            size: result.rows[0]?.size || 0,
            unit: 'MB'
          };
        case 'postgres':
          return {
            database: this.config.database || 'unknown',
            size: 0,
            unit: 'MB'
          };
        case 'sqlite': {
          if (!this.sqliteDb) {
            throw new Error('SQLite数据库未初始化');
          }
          const pageCount = this.sqliteDb.prepare('PRAGMA page_count').get() as any;
          const pageSize = this.sqliteDb.prepare('PRAGMA page_size').get() as any;
          return {
            database: this.config.database || 'unknown',
            size: Number(((Number(pageCount?.page_count ?? 0) * Number(pageSize?.page_size ?? 0)) / 1024 / 1024).toFixed(2)),
            unit: 'MB',
          };
        }
        default:
          throw new Error(`不支持的数据库类型: ${this.config.type}`);
      }
    } catch (error) {
      this.logger.error(`获取数据库大小失败: ${error.message}`, error.stack);
      return {
        database: this.config.database || 'unknown',
        size: 0,
        unit: 'MB'
      };
    }
  }

  /**
   * 执行事务
   */
  async executeTransaction(queries: Array<{ sql: string; params?: any[] }>): Promise<any[]> {
    this.logger.debug(`执行事务，查询数量: ${queries.length}`);

    if (this.config.type === 'sqlite') {
      if (!this.sqliteDb) {
        throw new Error('SQLite数据库未初始化');
      }
      return runSqliteTransaction(this.sqliteDb, async () => {
        const results: any[] = [];
        for (const query of queries) {
          this.recordSql(query.sql, query.params || []);
          results.push(executeSqliteStatement(this.sqliteDb!, query.sql, query.params || []));
        }
        return results;
      });
    }

    if (this.config.type !== 'mysql') {
      throw new Error('事务功能仅支持MySQL与SQLite');
    }

    const connection = await this.mysqlPool!.getConnection();
    const results: any[] = [];

    try {
      await connection.beginTransaction();

      for (const query of queries) {
        this.recordSql(query.sql, query.params || []);
        const [rows] = await connection.query(query.sql, query.params || []);
        results.push(toLastInsertIdHeader(rows));
      }

      await connection.commit();
      return results;
    } catch (error) {
      await connection.rollback();
      this.logger.error(`事务执行失败: ${error.message}`, error.stack);
      throw error;
    } finally {
      connection.release();
    }
  }

  /**
   * 初始化数据库连接
   */
  private initializeConnection(): void {
    this.logger.debug('初始化数据库连接');

    try {
      // 根据数据库类型初始化连接
      switch (this.config.type) {
        case 'mysql':
          this.initializeMySQLConnection();
          break;
        case 'postgres':
          this.initializePostgresConnection();
          break;
        case 'sqlite':
          this.initializeSQLiteConnection();
          break;
        default:
          throw new Error(`不支持的数据库类型: ${this.config.type}`);
      }
    } catch (error) {
      this.logger.error(`数据库连接初始化失败: ${error.message}`, error.stack);
      throw error;
    }
  }

  /**
   * 初始化MySQL连接
   */
  private initializeMySQLConnection(): void {
    this.logger.debug('初始化MySQL连接');

    try {
      const mysqlConfig = this.config as any;
      this.mysqlPool = mysql.createPool({
        host: mysqlConfig.host || 'localhost',
        port: mysqlConfig.port || 3306,
        user: mysqlConfig.username || mysqlConfig.user || 'root',
        password: mysqlConfig.password || '',
        database: mysqlConfig.database || 'test',
        charset: 'utf8mb4',
        // 日期时间按库内存储的字符串返回（yyyy-MM-dd HH:mm:ss），与官方 APIJSON 及 SQLite 行为一致，
        // 否则会被驱动转成 UTC ISO 字符串并发生时区偏移
        dateStrings: true,
        // 与连接测试保持一致：启用 SSL 时不校验证书链，兼容内网自签名证书
        ssl: mysqlConfig.ssl === true ? { rejectUnauthorized: false } : undefined,
        waitForConnections: true,
        connectionLimit: mysqlConfig.connectionLimit || 10,
        queueLimit: 0,
        enableKeepAlive: true,
        keepAliveInitialDelay: 0,
      });

      this.connection = {
        type: 'mysql',
        config: this.config,
        pool: this.mysqlPool as any,
      };

      this.logger.log('MySQL连接池初始化成功');
    } catch (error) {
      this.logger.error(`MySQL连接初始化失败: ${error.message}`, error.stack);
      throw error;
    }
  }

  /**
   * 初始化PostgreSQL连接
   */
  private initializePostgresConnection(): void {
    this.logger.debug('初始化PostgreSQL连接');
    // 简单实现：创建模拟连接
    this.connection = {
      type: 'postgres',
      config: this.config,
    };
  }

  /**
   * 初始化SQLite连接（node:sqlite 真实实现 + 按种子模式建表灌数据）
   */
  private initializeSQLiteConnection(): void {
    this.logger.debug('初始化SQLite连接');

    try {
      const sqliteConfig = this.config as any;
      this.sqliteDb = openSqliteDatabase(
        sqliteConfig.storage || sqliteConfig.database || ':memory:',
      );
      const seedMode = resolveSeedMode(sqliteConfig.seed);
      if (seedMode !== false) {
        seedSqliteDatabase(this.sqliteDb, seedMode);
        this.logger.log(`SQLite数据库已就绪并完成业务表初始化: ${sqliteConfig.storage || sqliteConfig.database || ':memory:'}`);
      } else {
        this.logger.log(`SQLite数据库已就绪（跳过自动建表）: ${sqliteConfig.storage || sqliteConfig.database || ':memory:'}`);
      }
      this.connection = {
        type: 'sqlite',
        config: this.config,
      };
    } catch (error) {
      this.logger.error(`SQLite连接初始化失败: ${(error as Error).message}`, (error as Error).stack);
      throw error;
    }
  }

  /**
   * 执行MySQL查询
   */
  private async executeMySQLQuery(sql: string, params: any[]): Promise<any> {
    this.logger.debug(`执行MySQL查询: ${sql}, 参数: ${JSON.stringify(params)}`);

    if (!this.mysqlPool) {
      throw new Error('MySQL连接池未初始化');
    }

    try {
      const [result, fields] = await this.mysqlPool.query(sql, params);
	    
      // 判断结果类型：ResultSetHeader（INSERT/UPDATE/DELETE）还是查询结果（SELECT）
      // ResultSetHeader 对象有 affectedRows、insertId 等属性
      const isResultSetHeader = result && typeof result === 'object' &&
                             'affectedRows' in result &&
                             'insertId' in result;
      
      if (isResultSetHeader) {
        // INSERT/UPDATE/DELETE 操作，返回 ResultSetHeader 对象
        return toLastInsertIdHeader(result);
      } else {
        // SELECT 查询，返回数组格式
        return {
          rows: Array.isArray(result) ? result : [],
          rowCount: Array.isArray(result) ? result.length : 0,
          fields: fields || [],
        };
      }
    } catch (error) {
      this.logger.error(`MySQL查询执行失败: ${error.message}`, error.stack);
      throw error;
    }
  }

  /**
   * 执行PostgreSQL查询
   */
  private async executePostgresQuery(sql: string, params: any[]): Promise<any> {
    this.logger.debug(`执行PostgreSQL查询: ${sql}, 参数: ${JSON.stringify(params)}`);
    // 简单实现：返回模拟数据
    return {
      rows: [],
      rowCount: 0,
    };
  }

  /**
   * 执行SQLite查询（node:sqlite 真实实现，结果归一化为 MySQL 兼容形态）
   */
  private async executeSQLiteQuery(sql: string, params: any[]): Promise<any> {
    this.logger.debug(`执行SQLite查询: ${sql}, 参数: ${JSON.stringify(params)}`);

    if (!this.sqliteDb) {
      throw new Error('SQLite数据库未初始化');
    }

    try {
      return executeSqliteStatement(this.sqliteDb, sql, params);
    } catch (error) {
      this.logger.error(`SQLite查询执行失败: ${(error as Error).message}`, (error as Error).stack);
      throw error;
    }
  }

  /**
   * 获取MySQL表结构
   */
  private async getMySQLTableSchema(tableName: string): Promise<any> {
    this.logger.debug(`获取MySQL表结构: ${tableName}`);

    if (!this.mysqlPool) {
      throw new Error('MySQL连接池未初始化');
    }

    try {
      // 获取列信息
      const columnsQuery = `
        SELECT 
          COLUMN_NAME as columnName,
          DATA_TYPE as dataType,
          COLUMN_TYPE as columnType,
          IS_NULLABLE as isNullable,
          COLUMN_KEY as columnKey,
          COLUMN_DEFAULT as columnDefault,
          EXTRA as extra,
          COLUMN_COMMENT as columnComment
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = ?
        ORDER BY ORDINAL_POSITION
      `;
      
      const columnsResult = await this.query(columnsQuery, [tableName]);

      // 获取索引信息
      const indexesQuery = `
        SELECT 
          INDEX_NAME as indexName,
          COLUMN_NAME as columnName,
          NON_UNIQUE as nonUnique,
          SEQ_IN_INDEX as seqInIndex
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = ?
        ORDER BY INDEX_NAME, SEQ_IN_INDEX
      `;
      
      const indexesResult = await this.query(indexesQuery, [tableName]);

      // 获取外键信息
      const foreignKeysQuery = `
        SELECT
          CONSTRAINT_NAME as constraintName,
          COLUMN_NAME as columnName,
          REFERENCED_TABLE_NAME as referencedTable,
          REFERENCED_COLUMN_NAME as referencedColumn
        FROM information_schema.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = ?
          AND REFERENCED_TABLE_NAME IS NOT NULL
      `;
      
      const foreignKeysResult = await this.query(foreignKeysQuery, [tableName]);

      // 获取表注释
      const tableCommentQuery = `
        SELECT TABLE_COMMENT as comment
        FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = ?
      `;
      
      const tableCommentResult = await this.query(tableCommentQuery, [tableName]);

      // 整理索引信息
      const indexesMap = new Map<string, any[]>();
      for (const row of indexesResult.rows) {
        if (!indexesMap.has(row.indexName)) {
          indexesMap.set(row.indexName, []);
        }
        indexesMap.get(row.indexName)!.push({
          columnName: row.columnName,
          nonUnique: row.nonUnique === 1,
          seqInIndex: row.seqInIndex,
        });
      }

      const indexes = Array.from(indexesMap.entries()).map(([name, columns]) => ({
        name,
        columns,
        unique: columns.every((c: any) => !c.nonUnique),
        primary: name === 'PRIMARY',
      }));

      // 整理外键信息
      const foreignKeys = foreignKeysResult.rows.map((row: any) => ({
        constraintName: row.constraintName,
        columnName: row.columnName,
        referencedTable: row.referencedTable,
        referencedColumn: row.referencedColumn,
      }));

      return {
        tableName,
        comment: tableCommentResult.rows[0]?.comment || '',
        columns: columnsResult.rows.map((row: any) => ({
          name: row.columnName,
          type: row.dataType,
          fullType: row.columnType,
          nullable: row.isNullable === 'YES',
          primaryKey: row.columnKey === 'PRI',
          autoIncrement: row.extra?.includes('auto_increment') || false,
          default: row.columnDefault,
          comment: row.columnComment || '',
        })),
        indexes,
        foreignKeys,
      };
    } catch (error) {
      this.logger.error(`获取MySQL表结构失败: ${error.message}`, error.stack);
      throw error;
    }
  }

  /**
   * 获取PostgreSQL表结构
   */
  private async getPostgresTableSchema(tableName: string): Promise<any> {
    this.logger.debug(`获取PostgreSQL表结构: ${tableName}`);
    // 简单实现：返回模拟数据
    return {
      tableName,
      columns: [],
      constraints: [],
      indexes: [],
    };
  }

  /**
   * 获取SQLite表结构（PRAGMA table_info / index_list / index_info / foreign_key_list）
   */
  private async getSQLiteTableSchema(tableName: string): Promise<any> {
    this.logger.debug(`获取SQLite表结构: ${tableName}`);

    if (!this.sqliteDb) {
      throw new Error('SQLite数据库未初始化');
    }

    const db = this.sqliteDb;
    if (!/^[A-Za-z0-9_]+$/.test(tableName)) {
      throw new Error(`非法表名: ${tableName}`);
    }
    const tableColumns = db.prepare(`PRAGMA table_info(\`${tableName}\`)`).all() as any[];
    if (tableColumns.length === 0) {
      return { tableName, comment: '', columns: [], indexes: [], foreignKeys: [] };
    }

    const createSqlRow = db.prepare('SELECT sql FROM sqlite_master WHERE type = \'table\' AND name = ?').get(tableName) as any;
    const createSql = String(createSqlRow?.sql ?? '');
    const autoIncrement = /AUTOINCREMENT/i.test(createSql) || /`id`[^,]*INTEGER[^,]*PRIMARY KEY/i.test(createSql);

    const columns = tableColumns.map((col) => ({
      name: col.name,
      type: String(col.type || 'BLOB').toLowerCase(),
      fullType: String(col.type || 'BLOB'),
      nullable: !col.notnull,
      primaryKey: col.pk > 0,
      autoIncrement: col.pk > 0 && autoIncrement && String(col.type).toUpperCase() === 'INTEGER',
      default: col.dflt_value,
      comment: '',
    }));

    const indexRows = db.prepare(`PRAGMA index_list(\`${tableName}\`)`).all() as any[];
    const indexes = [];
    for (const idx of indexRows) {
      const indexName = String(idx.name).replace(/`/g, '');
      const idxColumns = db.prepare(`PRAGMA index_info(\`${indexName}\`)`).all() as any[];
      indexes.push({
        name: idx.name,
        columns: idxColumns.map((c) => ({
          columnName: c.name,
          nonUnique: !idx.unique,
          seqInIndex: c.seqno + 1,
        })),
        unique: !!idx.unique,
        primary: idx.origin === 'pk',
      });
    }

    const fkRows = db.prepare(`PRAGMA foreign_key_list(\`${tableName}\`)`).all() as any[];
    const foreignKeys = fkRows.map((fk) => ({
      constraintName: `fk_${tableName}_${fk.from}`,
      columnName: fk.from,
      referencedTable: fk.table,
      referencedColumn: fk.to,
    }));

    // INTEGER PRIMARY KEY（rowid 主键）不产生实体索引：按列元数据合成 PRIMARY 索引
    const pkColumns = tableColumns.filter((col) => col.pk > 0);
    if (pkColumns.length > 0 && !indexes.some((i) => i.primary)) {
      indexes.push({
        name: 'PRIMARY',
        columns: pkColumns.map((col, index) => ({
          columnName: col.name,
          nonUnique: false,
          seqInIndex: index + 1,
        })),
        unique: true,
        primary: true,
      });
    }

    return { tableName, comment: '', columns, indexes, foreignKeys };
  }

  /**
   * 获取MySQL所有表
   */
  private async getMySQLTables(): Promise<string[]> {
    this.logger.debug('获取MySQL所有表');

    if (!this.mysqlPool) {
      throw new Error('MySQL连接池未初始化');
    }

    try {
      const query = `
        SELECT TABLE_NAME as tableName
        FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_TYPE = 'BASE TABLE'
        ORDER BY TABLE_NAME
      `;
      
      const result = await this.query(query);
      return result.rows.map((row: any) => row.tableName);
    } catch (error) {
      this.logger.error(`获取MySQL所有表失败: ${error.message}`, error.stack);
      throw error;
    }
  }

  /**
   * 获取PostgreSQL所有表
   */
  private async getPostgresTables(): Promise<string[]> {
    this.logger.debug('获取PostgreSQL所有表');
    // 简单实现：返回模拟数据
    return [];
  }

  /**
   * 获取SQLite所有表
   */
  private async getSQLiteTables(): Promise<string[]> {
    this.logger.debug('获取SQLite所有表');

    if (!this.sqliteDb) {
      throw new Error('SQLite数据库未初始化');
    }

    const rows = this.sqliteDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as any[];
    return rows.map((row) => row.name);
  }

  /**
   * 关闭数据库连接
   */
  async close(): Promise<void> {
    this.logger.debug('关闭数据库连接');

    try {
      // 根据数据库类型关闭连接
      switch (this.config.type) {
        case 'mysql':
          await this.closeMySQLConnection();
          break;
        case 'postgres':
          await this.closePostgresConnection();
          break;
        case 'sqlite':
          await this.closeSQLiteConnection();
          break;
        default:
          throw new Error(`不支持的数据库类型: ${this.config.type}`);
      }
    } catch (error) {
      this.logger.error(`关闭数据库连接失败: ${error.message}`, error.stack);
      throw error;
    }
  }

  /**
   * 关闭MySQL连接
   */
  private async closeMySQLConnection(): Promise<void> {
    this.logger.debug('关闭MySQL连接');

    if (this.mysqlPool) {
      try {
        await this.mysqlPool.end();
        this.mysqlPool = null;
        this.connection = null;
        this.logger.log('MySQL连接池已关闭');
      } catch (error) {
        this.logger.error(`关闭MySQL连接失败: ${error.message}`, error.stack);
        throw error;
      }
    }
  }

  /**
   * 关闭PostgreSQL连接
   */
  private async closePostgresConnection(): Promise<void> {
    this.logger.debug('关闭PostgreSQL连接');
    // 简单实现：清空连接
    this.connection = null;
  }

  /**
   * 关闭SQLite连接
   */
  private async closeSQLiteConnection(): Promise<void> {
    this.logger.debug('关闭SQLite连接');
    if (this.sqliteDb) {
      try {
        this.sqliteDb.close();
        this.sqliteDb = null;
        this.connection = null;
        this.logger.log('SQLite连接已关闭');
      } catch (error) {
        this.logger.error(`关闭SQLite连接失败: ${(error as Error).message}`, (error as Error).stack);
        throw error;
      }
    }
  }
}

/** 种子配置归一化：false 表示完全不建表；true/未传等同 always；auto/never 按字面 */
function resolveSeedMode(seed: unknown): SeedMode | false {
  if (seed === false) {
    return false;
  }
  if (seed === 'auto' || seed === 'never') {
    return seed;
  }
  return 'always';
}
