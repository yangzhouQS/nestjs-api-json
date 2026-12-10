/**
 * createServer 启动测试：真实监听 + 内存 SQLite + Node 内置 fetch，覆盖端口/Host 校验/CORS/日志关联/Swagger/关闭
 */

import { afterEach, describe, expect, it } from 'vitest';
import { request as httpRequest } from 'node:http';
import { createServer, ServerLogEntry, StartedServer, CreateServerOptions } from './create-server';

// 参照 src/test/sqlite-test.util.ts 的方式准备内存 SQLite 环境（dotenv 不会覆盖已存在的 process.env）
process.env.DB_TYPE = 'sqlite';
process.env.DB_STORAGE = ':memory:';
process.env.DB_DATABASE = ':memory:';
process.env.DB_SQLITE_SEED = 'true';
process.env.CACHE_TYPE = 'memory';
process.env.GLOBAL_PREFIX = '';

const startedServers: StartedServer[] = [];

async function startServer(options: CreateServerOptions = {}): Promise<StartedServer> {
  const server = await createServer(options);
  startedServers.push(server);
  return server;
}

afterEach(async () => {
  while (startedServers.length > 0) {
    await startedServers.pop()!.close();
  }
});

/** 以指定 Host 头发起原始 GET（fetch 禁止改写 Host 头，须用 node:http） */
function rawGet(port: number, path: string, hostHeader: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method: 'GET', headers: { Host: hostHeader } },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('createServer', () => {
  it('port 0 + host 127.0.0.1：返回系统分配的数字端口，baseUrl 可访问', async () => {
    const server = await startServer({ host: '127.0.0.1', port: 0 });
    expect(typeof server.port).toBe('number');
    expect(server.port).toBeGreaterThan(0);
    expect(server.baseUrl.startsWith('http://127.0.0.1:')).toBe(true);

    const res = await fetch(`${server.baseUrl}/get?table=User&id=1`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.code).toBe(200);
  });

  it('allowedHosts 空数组：伪造 Host 得到 403 与 code 403，localhost 放行', async () => {
    const server = await startServer({ host: '127.0.0.1', port: 0, allowedHosts: [] });

    const bad = await rawGet(server.port, '/get?table=User&id=1', 'evil.example.com');
    expect(bad.status).toBe(403);
    expect(JSON.parse(bad.body)).toEqual({ code: 403, msg: 'Host 不被允许' });

    const good = await fetch(`http://localhost:${server.port}/get?table=User&id=1`);
    expect(good.status).toBe(200);
    const body = (await good.json()) as Record<string, any>;
    expect(body.code).toBe(200);
  });

  it('corsOrigins false：响应不带 Access-Control-Allow-Origin 头', async () => {
    const server = await startServer({ host: '127.0.0.1', port: 0, corsOrigins: false });
    const res = await fetch(`${server.baseUrl}/get?table=User&id=1`);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('corsOrigins 数组：白名单来源回显，白名单外来源不回显（预检验证）', async () => {
    const origin = 'http://localhost:5173';
    const server = await startServer({ host: '127.0.0.1', port: 0, corsOrigins: [origin] });

    const allowed = await fetch(`${server.baseUrl}/get`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
    });
    expect(allowed.headers.get('access-control-allow-origin')).toBe(origin);

    const denied = await fetch(`${server.baseUrl}/get`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://evil.example.com', 'Access-Control-Request-Method': 'POST' },
    });
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('跨域响应暴露 X-Apijson-Request-Id，预检放行授权头与 JSON 内容类型', async () => {
    const origin = 'app://apijson-desktop';
    const server = await startServer({ host: '127.0.0.1', port: 0, corsOrigins: [origin] });

    const res = await fetch(`${server.baseUrl}/get?table=User&id=1`, { headers: { Origin: origin } });
    expect(res.headers.get('access-control-allow-origin')).toBe(origin);
    expect(res.headers.get('access-control-expose-headers')).toBe('X-Apijson-Request-Id');
    expect(res.headers.get('x-apijson-request-id')).toBeTruthy();

    const preflight = await fetch(`${server.baseUrl}/gets`, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-headers')).toContain('authorization');
  });

  it('log 回调：收到带 sql 与 requestId 的 DatabaseService 日志，且与响应头一致', async () => {
    const entries: ServerLogEntry[] = [];
    const server = await startServer({
      host: '127.0.0.1',
      port: 0,
      log: (entry) => entries.push(entry),
    });

    const res = await fetch(`${server.baseUrl}/get?table=User&id=1`);
    const requestId = res.headers.get('x-apijson-request-id');
    expect(requestId).toBeTruthy();

    const sqlEntries = entries.filter(
      (entry) =>
        entry.scope === 'DatabaseService' &&
        entry.sql !== undefined &&
        entry.requestId === requestId,
    );
    expect(sqlEntries.length).toBeGreaterThan(0);
    expect(sqlEntries[0].level).toBe('debug');
    expect(sqlEntries[0].message).toBe('执行SQL语句');
    expect(Array.isArray(sqlEntries[0].params)).toBe(true);
  });

  it('写入请求经事务执行的 SQL 也带请求标识', async () => {
    process.env.LOCAL_ADMIN = '1';
    const entries: ServerLogEntry[] = [];
    const server = await startServer({
      host: '127.0.0.1',
      port: 0,
      log: (entry) => entries.push(entry),
    });
    const issued = (await server.admin!.call('auth.issueToken', { role: 'OWNER', id: 1 })) as { token: string };

    for (const [endpoint, body] of [
      ['post', { Moment: { userId: 1, content: '事务日志校验' } }],
      ['put', { Moment: { id: 1, content: '事务日志更新' } }],
      ['delete', { Comment: { id: 1 } }],
    ] as const) {
      const res = await fetch(`${server.baseUrl}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${issued.token}` },
        body: JSON.stringify(body),
      });
      const payload = (await res.json()) as Record<string, any>;
      expect(payload.code).toBe(200);
      const requestId = res.headers.get('x-apijson-request-id');
      const matched = entries.filter((entry) => entry.requestId === requestId && entry.sql);
      expect(matched.length).toBeGreaterThan(0);
    }
  });

  it('swagger false 时 /docs 返回错误 JSON；默认时可拿到 Swagger 页面', async () => {
    const noDocs = await startServer({ host: '127.0.0.1', port: 0, swagger: false });
    const missing = await fetch(`${noDocs.baseUrl}/docs`);
    const missingBody = (await missing.json()) as Record<string, any>;
    expect(missingBody.code).toBe(404);
    expect(missing.headers.get('content-type')).toContain('application/json');

    const withDocs = await startServer({ host: '127.0.0.1', port: 0 });
    const docs = await fetch(`${withDocs.baseUrl}/docs`);
    expect(docs.status).toBe(200);
    expect(await docs.text()).toContain('Swagger UI');
  });

  it('close 后端口不再监听，重复调用 close 不报错', async () => {
    const server = await startServer({ host: '127.0.0.1', port: 0 });
    const port = server.port;

    const before = await fetch(`http://127.0.0.1:${port}/get?table=User&id=1`);
    expect((await before.json() as Record<string, any>).code).toBe(200);

    await server.close();
    await expect(server.close()).resolves.toBeUndefined();
    await expect(fetch(`http://127.0.0.1:${port}/get?table=User&id=1`)).rejects.toThrow();
  });
});

describe('createServer 管理通道', () => {
  const originalLocalAdmin = process.env.LOCAL_ADMIN;

  afterEach(() => {
    if (originalLocalAdmin === undefined) {
      delete process.env.LOCAL_ADMIN;
    } else {
      process.env.LOCAL_ADMIN = originalLocalAdmin;
    }
  });

  it('LOCAL_ADMIN=1：started.admin 存在且能调用 server.info', async () => {
    process.env.LOCAL_ADMIN = '1';
    const server = await startServer({ host: '127.0.0.1', port: 0 });
    expect(server.admin).toBeDefined();

    const info = (await server.admin!.call('server.info')) as Record<string, any>;
    expect(info.baseUrl).toBe(server.baseUrl);
    expect(info.port).toBe(server.port);
    expect(info.dbType).toBe('sqlite');
    expect(info.dbName).toBe(':memory:');
    expect(info.dbVersion).toMatch(/^SQLite/);
    expect(typeof info.startedAt).toBe('number');

    await expect(server.admin!.call('no.such.method')).rejects.toMatchObject({ code: 'UNKNOWN_METHOD' });
  });

  it('未设置 LOCAL_ADMIN：started.admin 为 undefined', async () => {
    delete process.env.LOCAL_ADMIN;
    const server = await startServer({ host: '127.0.0.1', port: 0 });
    expect(server.admin).toBeUndefined();
  });
});
