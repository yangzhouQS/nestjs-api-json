/**
 * 可导入的服务启动函数：把 main.ts 的启动流水线参数化（主机/端口/前缀/CORS/Host 校验/Swagger/日志），命令行与桌面端共用
 */

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import compression from 'compression';
import process from 'node:process';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from '../app.module';
import { APIJSONExceptionFilter } from '../common/filters/apijson-exception.filter';
import { setLogSink } from '../common/logging/server-log';
import { BridgeLogger } from '../common/logging/bridge-logger';
import { LocalAdminService } from '../modules/local-admin/local-admin.service';
import { testConnectionWith } from '../modules/database/connection-checker';

export { testConnectionWith };
export type { ConnectionTestConfig, ConnectionTestResult } from '../modules/database/connection-checker';

export interface CreateServerOptions {
  /** 不传时与现状一致：监听全部网卡 */
  host?: string;
  /** 不传时取 PORT 或 3000；传 0 由系统分配空闲端口 */
  port?: number;
  /** 不传时取 GLOBAL_PREFIX；空字符串表示不加前缀 */
  globalPrefix?: string;
  /** 不传时保持现状；false 表示不启用 CORS；数组表示来源白名单（不带 credentials） */
  corsOrigins?: string[] | false;
  /** 不传或 false 时不校验；传数组（可为空）时启用 Host 头校验，回环地址自动放行 */
  allowedHosts?: string[] | false;
  /** 默认 true；为 false 时不挂 Swagger */
  swagger?: boolean;
  /** 服务日志回调，传入后所有服务日志只经回调输出，不再写标准输出 */
  log?: (entry: ServerLogEntry) => void;
}

export interface ServerLogEntry {
  /** 毫秒时间戳 */
  time: number;
  level: 'log' | 'warn' | 'error' | 'debug';
  /** 来源类名，如 DatabaseService */
  scope: string;
  message: string;
  /** 属于某次 API 请求时存在 */
  requestId?: string;
  /** 数据库日志附带 */
  sql?: string;
  /** 数据库日志附带 */
  params?: unknown[];
}

/** 管理错误：带机器可读的错误码 */
export type AdminError = { code: string; message: string };

/** 管理通道调用入口：对象形态，避免与 Function.prototype.call 混淆 */
export interface AdminCaller {
  call(method: string, params?: unknown): Promise<unknown>;
}

export interface StartedServer {
  app: INestApplication;
  port: number;
  /** http://<host 或 127.0.0.1>:<端口> */
  baseUrl: string;
  /** 仅 LOCAL_ADMIN=1 时存在，否则为 undefined */
  admin?: AdminCaller;
  close(): Promise<void>;
}

/** 跨域响应需要显式暴露的自定义响应头：桌面端调试台靠它把请求与 SQL 日志关联起来 */
export const REQUEST_ID_HEADER = 'X-Apijson-Request-Id';
const CORS_EXPOSED_HEADERS = [REQUEST_ID_HEADER];

/** 启动服务：监听完成后返回端口与关闭句柄，可重复调用 close 而不报错 */
export async function createServer(options: CreateServerOptions = {}): Promise<StartedServer> {
  if (options.log) {
    setLogSink(options.log);
  }
  const bridgeLogger = options.log ? new BridgeLogger() : undefined;
  const app = await NestFactory.create(AppModule, bridgeLogger ? { logger: bridgeLogger } : undefined);

  // Host 校验：中间件须在监听前注册，而实际端口监听后才知道，故读取可变集合，监听完成后回填回环地址
  const allowedHostsList = Array.isArray(options.allowedHosts) ? options.allowedHosts : undefined;
  const allowedHostSet = new Set<string>();
  if (allowedHostsList) {
    for (const entry of allowedHostsList) {
      allowedHostSet.add(entry.toLowerCase());
    }
    app.use((req: Request, res: Response, next: NextFunction) => {
      const host = String(req.headers.host ?? '').toLowerCase();
      if (!allowedHostSet.has(host)) {
        res.status(403).json({ code: 403, msg: 'Host 不被允许' });
        return;
      }
      next();
    });
  }

  if (options.corsOrigins === false) {
    // 不启用 CORS
  } else if (Array.isArray(options.corsOrigins)) {
    app.enableCors({ origin: options.corsOrigins, credentials: false, exposedHeaders: CORS_EXPOSED_HEADERS });
  } else {
    app.enableCors({
      origin: true,
      credentials: true,
      exposedHeaders: CORS_EXPOSED_HEADERS,
    });
  }

  app.use(compression());
  app.use(helmet());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: false,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  app.useGlobalFilters(new APIJSONExceptionFilter());

  const globalPrefix = options.globalPrefix ?? process.env.GLOBAL_PREFIX ?? '';
  if (globalPrefix) {
    app.setGlobalPrefix(globalPrefix);
  }

  if (options.swagger !== false) {
    const config = new DocumentBuilder()
      .setTitle('APIJSON Server API')
      .setDescription('基于 NestJS 的 APIJSON 官方对齐实现（/get /head /gets /heads /post /put /delete /crud）')
      .setVersion('2.0.0')
      .addTag('apijson', 'APIJSON 官方端点')
      .addBearerAuth()
      .build();

    const documentFactory = () => SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('docs', app, documentFactory);
  }

  const requestedPort = options.port !== undefined ? options.port : Number(process.env.PORT) || 3000;
  if (options.host !== undefined) {
    await app.listen(requestedPort, options.host);
  } else {
    await app.listen(requestedPort);
  }

  const actualPort = resolveListeningPort(app, requestedPort);
  if (allowedHostsList) {
    allowedHostSet.add(`127.0.0.1:${actualPort}`);
    allowedHostSet.add(`localhost:${actualPort}`);
    allowedHostSet.add(`[::1]:${actualPort}`);
  }

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    try {
      await app.close();
    } finally {
      if (options.log) {
        setLogSink(undefined);
      }
    }
  };

  const started: StartedServer = {
    app,
    port: actualPort,
    baseUrl: `http://${options.host ?? '127.0.0.1'}:${actualPort}`,
    close,
  };

  // 管理通道：仅 LOCAL_ADMIN=1 时对外暴露（命令行启动保持 undefined）
  if (process.env.LOCAL_ADMIN === '1') {
    const localAdmin = app.get(LocalAdminService);
    localAdmin.setServerInfo({
      baseUrl: started.baseUrl,
      port: actualPort,
      startedAt: Date.now(),
    });
    localAdmin.setShutdownHandler(() => close());
    started.admin = {
      call: (method: string, params?: unknown) => localAdmin.call(method, params),
    };
  }

  return started;
}

/** 从底层 HTTP 服务取实际监听端口（传 0 时为系统分配值） */
function resolveListeningPort(app: INestApplication, fallback: number): number {
  const address = app.getHttpServer().address();
  if (address && typeof address === 'object' && typeof address.port === 'number') {
    return address.port;
  }
  return fallback;
}
