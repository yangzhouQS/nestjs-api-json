/**
 * SQLite 端到端测试工具
 * - 以 :memory: SQLite 启动完整 AppModule（含自动建业务表 + 演示数据）
 * - 提供 JWT 角色令牌签发、业务数据重置、supertest 请求封装
 * - 设置了 APIJSON_TEST_MYSQL_PORT 时切换为 MySQL 镜像模式：
 *   把同一份演示库搬到独立的 MySQL 库上，让接口用例在 MySQL 上重复运行（见 mysql-test-bridge.ts）
 */

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { DatabaseSync } from 'node:sqlite';
import { AppModule } from '@/app.module';
import { DatabaseService } from '@/modules/database/database.service';
import { MetadataService } from '@/modules/metadata/metadata.service';
import { CacheService } from '@/modules/cache/cache.service';
import { resetSqliteBusinessData } from '@/modules/database/sqlite-seeder';
import { APIJSONExceptionFilter } from '@/common/filters/apijson-exception.filter';
import {
  createGoldenSource,
  createMysqlMirrorDatabase,
  dropMysqlMirrorDatabase,
  isMysqlTestMode,
  mysqlTestConnectionInfo,
  resetMysqlMirrorDatabase,
} from './mysql-test-bridge';

export interface VisitorPayload {
  id: number;
  role: 'ADMIN' | 'OWNER' | 'LOGIN' | 'CONTACT' | 'CIRCLE' | 'UNKNOWN';
}

export interface SqliteTestContext {
  app: INestApplication;
  database: DatabaseService;
  metadata: MetadataService;
  cache: CacheService;
  sqlite: DatabaseSync;
  jwt: JwtService;
  /** MySQL 镜像模式下使用的独立库名 */
  databaseName?: string;
  /** 重置业务表演示数据并清空缓存（不动 access/request 配置） */
  resetData(): Promise<void>;
  /** 签发 Bearer 令牌 */
  token(visitor: VisitorPayload): string;
  /** POST JSON 到官方端点 */
  post(path: string, body: unknown, visitor?: VisitorPayload): request.Test;
  /** GET 查询参数请求 */
  get(path: string, query: Record<string, unknown>, visitor?: VisitorPayload): request.Test;
}

type ServiceRefs = Pick<SqliteTestContext, 'database' | 'metadata' | 'cache' | 'jwt'>;

async function startApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalFilters(new APIJSONExceptionFilter());
  await app.init();
  return app;
}

function collectServices(app: INestApplication): ServiceRefs {
  return {
    database: app.get(DatabaseService),
    metadata: app.get(MetadataService),
    cache: app.get(CacheService),
    jwt: app.get(JwtService),
  };
}

function buildContext(
  app: INestApplication,
  refs: ServiceRefs,
  sqlite: DatabaseSync,
  resetData: () => Promise<void>,
  databaseName?: string,
): SqliteTestContext {
  const { jwt } = refs;
  return {
    app,
    ...refs,
    sqlite,
    databaseName,
    resetData,
    token: (visitor) => jwt.sign({ sub: visitor.id, role: visitor.role }) as string,
    post: (path, body, visitor) => {
      const req = request(app.getHttpServer()).post(path).send(body as object);
      return visitor ? req.set('Authorization', `Bearer ${jwt.sign({ sub: visitor.id, role: visitor.role })}`) : req;
    },
    get: (path, query, visitor) => {
      const req = request(app.getHttpServer()).get(path).query(query as Record<string, string>);
      return visitor ? req.set('Authorization', `Bearer ${jwt.sign({ sub: visitor.id, role: visitor.role })}`) : req;
    },
  };
}

async function createMysqlMirrorTestApp(): Promise<SqliteTestContext> {
  const source = createGoldenSource();
  const databaseName = await createMysqlMirrorDatabase(source);
  process.env.DB_TYPE = 'mysql';
  process.env.DB_HOST = mysqlTestConnectionInfo.host;
  process.env.DB_PORT = String(mysqlTestConnectionInfo.port);
  process.env.DB_USERNAME = mysqlTestConnectionInfo.user;
  process.env.DB_PASSWORD = mysqlTestConnectionInfo.password;
  process.env.DB_DATABASE = databaseName;
  process.env.DB_SSL = 'false';
  process.env.CACHE_TYPE = 'memory';
  process.env.GLOBAL_PREFIX = '';

  const app = await startApp();
  const refs = collectServices(app);
  return buildContext(
    app,
    refs,
    source,
    async () => {
      await resetMysqlMirrorDatabase(databaseName);
      await refs.cache.flush();
    },
    databaseName,
  );
}

export async function createSqliteTestApp(): Promise<SqliteTestContext> {
  if (isMysqlTestMode) {
    return createMysqlMirrorTestApp();
  }
  process.env.DB_TYPE = 'sqlite';
  process.env.DB_STORAGE = ':memory:';
  process.env.DB_DATABASE = ':memory:';
  process.env.DB_SQLITE_SEED = 'true';
  process.env.CACHE_TYPE = 'memory';
  process.env.GLOBAL_PREFIX = '';

  const app = await startApp();
  const refs = collectServices(app);
  const sqlite = (refs.database as any).sqliteDb as DatabaseSync;

  return buildContext(app, refs, sqlite, async () => {
    resetSqliteBusinessData(sqlite);
    await refs.cache.flush();
  });
}

export async function closeSqliteTestApp(ctx: SqliteTestContext): Promise<void> {
  await ctx.app.close();
  if (ctx.databaseName) {
    await dropMysqlMirrorDatabase(ctx.databaseName);
    try {
      ctx.sqlite?.close?.();
    } catch {
      // 源库可能已被用例关闭
    }
  }
}

/** 常用角色令牌 */
export const ADMIN = { id: 1, role: 'ADMIN' } as const;
export const OWNER_1 = { id: 1, role: 'OWNER' } as const;
export const OWNER_2 = { id: 2, role: 'OWNER' } as const;
export const LOGIN_2 = { id: 2, role: 'LOGIN' } as const;
