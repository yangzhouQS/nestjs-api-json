/**
 * Visitor 访问者上下文（对齐官方 Visitor/Verifier userId-role 模型）
 * 通过 AsyncLocalStorage 在整条请求链路传递，未登录 role=UNKNOWN
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export interface Visitor {
  id: number | string | null;
  role: string;
  /** JWT 原始 claims */
  claims?: Record<string, any>;
}

export const VISITOR_UNKNOWN: Visitor = { id: null, role: 'UNKNOWN' };

const visitorStorage = new AsyncLocalStorage<Visitor>();

export function runWithVisitor<T>(visitor: Visitor, fn: () => T): T {
  return visitorStorage.run(visitor, fn);
}

export function getCurrentVisitor(): Visitor {
  return visitorStorage.getStore() ?? VISITOR_UNKNOWN;
}
