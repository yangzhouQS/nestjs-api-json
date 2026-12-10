/**
 * 独立连接测试：SQLite 文件存在/可创建/父目录缺失三种，MySQL 连不上的端口
 */

import { describe, it, expect, afterAll } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as net from 'node:net';
import { testConnectionWith } from './connection-checker';

const WORK_DIR = 'D:/tools/tmp/TEMP/kilo/connection-checker-spec';

/** 找一个当前未监听的本地端口 */
function findClosedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as net.AddressInfo;
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
}

describe('testConnectionWith', () => {
  afterAll(() => {
    if (fs.existsSync(WORK_DIR)) {
      fs.rmSync(WORK_DIR, { recursive: true, force: true });
    }
  });

  describe('SQLite', () => {
    it('文件存在：只读打开校验成功并返回版本号', async () => {
      fs.mkdirSync(WORK_DIR, { recursive: true });
      const file = path.join(WORK_DIR, 'exists.db');
      const db = new DatabaseSync(file);
      db.exec('CREATE TABLE IF NOT EXISTS `t` (`id` INTEGER PRIMARY KEY)');
      db.close();

      const result = await testConnectionWith({ type: 'sqlite', storage: file });
      expect(result.ok).toBe(true);
      expect(result.version).toMatch(/^SQLite \d+\.\d+/);
      expect(result.willCreate).toBeUndefined();
    });

    it('文件不存在但父目录存在且可写：返回 willCreate', async () => {
      fs.mkdirSync(WORK_DIR, { recursive: true });
      const file = path.join(WORK_DIR, 'fresh.db');
      const result = await testConnectionWith({ type: 'sqlite', storage: file });
      expect(result.ok).toBe(true);
      expect(result.willCreate).toBe(true);
      expect(result.version).toMatch(/^SQLite \d+\.\d+/);
      expect(fs.existsSync(file)).toBe(false);
    });

    it('父目录不存在：返回 ok:false 与可读原因', async () => {
      const file = path.join(WORK_DIR, 'missing-dir', 'x.db');
      const result = await testConnectionWith({ type: 'sqlite', storage: file });
      expect(result.ok).toBe(false);
      expect(typeof result.message).toBe('string');
      expect(result.message!.length).toBeGreaterThan(0);
    });
  });

  describe('MySQL', () => {
    it('连一个不存在的本地端口：ok:false 且耗时不超过 6 秒', async () => {
      const port = await findClosedPort();
      const startAt = Date.now();
      const result = await testConnectionWith({
        type: 'mysql',
        host: '127.0.0.1',
        port,
        user: 'root',
        password: 'no-such-password',
        database: 'test',
      });
      const elapsed = Date.now() - startAt;
      expect(result.ok).toBe(false);
      expect(typeof result.message).toBe('string');
      expect(result.message!.length).toBeGreaterThan(0);
      expect(elapsed).toBeLessThan(6000);
    });
  });

  it('非法配置不抛异常：非对象/未知类型返回 ok:false', async () => {
    await expect(testConnectionWith(null)).resolves.toMatchObject({ ok: false });
    await expect(testConnectionWith([])).resolves.toMatchObject({ ok: false });
    await expect(testConnectionWith({ type: 'oracle' })).resolves.toMatchObject({ ok: false });
  });
});
