/**
 * 请求上下文：基于 AsyncLocalStorage 携带 requestId，使请求内的日志可关联同一次请求
 */

import { AsyncLocalStorage } from 'node:async_hooks';

interface RequestContext {
  requestId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** 在指定 requestId 的上下文中执行 fn（含其全部异步延续） */
export function runWithRequestId<T>(requestId: string, fn: () => T): T {
  return storage.run({ requestId }, fn);
}

/** 读取当前上下文的 requestId，处于任何请求之外时返回 undefined */
export function getRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}
