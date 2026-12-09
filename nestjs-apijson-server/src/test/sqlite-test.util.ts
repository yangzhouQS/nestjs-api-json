/**
 * SQLite 端到端测试工具
 * - 以 :memory: SQLite 启动完整 AppModule（含自动建业务表 + 演示数据）
 * - 提供 JWT 角色令牌签发、业务数据重置、supertest 请求封装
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
  /** 重置业务表演示数据并清空缓存（不动 access/request 配置） */
  resetData(): Promise<void>;
  /** 签发 Bearer 令牌 */
  token(visitor: VisitorPayload): string;
  /** POST JSON 到官方端点 */
  post(path: string, body: unknown, visitor?: VisitorPayload): request.Test;
  /** GET 查询参数请求 */
  get(path: string, query: Record<string, unknown>, visitor?: VisitorPayload): request.Test;
}

export async function createSqliteTestApp(): Promise<SqliteTestContext> {
  process.env.DB_TYPE = 'sqlite';
  process.env.DB_STORAGE = ':memory:';
  process.env.DB_DATABASE = ':memory:';
  process.env.DB_SQLITE_SEED = 'true';
  process.env.CACHE_TYPE = 'memory';
  process.env.GLOBAL_PREFIX = '';

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalFilters(new APIJSONExceptionFilter());
  await app.init();

  const database = app.get(DatabaseService);
  const metadata = app.get(MetadataService);
  const cache = app.get(CacheService);
  const jwt = app.get(JwtService);
  const sqlite = (database as any).sqliteDb as DatabaseSync;

  return {
    app,
    database,
    metadata,
    cache,
    sqlite,
    jwt,
    resetData: async () => {
      resetSqliteBusinessData(sqlite);
      await cache.flush();
    },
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

export async function closeSqliteTestApp(ctx: SqliteTestContext): Promise<void> {
  await ctx.app.close();
}

/** 常用角色令牌 */
export const ADMIN = { id: 1, role: 'ADMIN' } as const;
export const OWNER_1 = { id: 1, role: 'OWNER' } as const;
export const OWNER_2 = { id: 2, role: 'OWNER' } as const;
export const LOGIN_2 = { id: 2, role: 'LOGIN' } as const;
