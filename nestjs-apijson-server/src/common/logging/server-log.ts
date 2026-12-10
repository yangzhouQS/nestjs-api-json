/**
 * 统一日志出口：有接收方时逐条转发（自动附带当前请求的 requestId），否则按 ConsoleLogger 格式输出控制台
 */

import { ConsoleLogger } from '@nestjs/common';
import { getRequestId } from './request-context';
import type { ServerLogEntry } from '@/bootstrap/create-server';

type LogSink = (entry: ServerLogEntry) => void;

let sink: LogSink | undefined;
const consoleLogger = new ConsoleLogger();

/** 设置日志接收方，传 undefined 恢复控制台输出 */
export function setLogSink(next: LogSink | undefined): void {
  sink = next;
}

/** 统一日志出口：自动附带 requestId 后转发给接收方或输出控制台 */
export function recordLog(entry: ServerLogEntry): void {
  const requestId = entry.requestId ?? getRequestId();
  const enriched = requestId ? { ...entry, requestId } : entry;
  if (sink) {
    sink(enriched);
    return;
  }
  consoleLogger[enriched.level](formatConsoleMessage(enriched), enriched.scope);
}

/** 控制台消息：附带 SQL 与参数，保持与旧字符串日志一致的观感 */
function formatConsoleMessage(entry: ServerLogEntry): string {
  let message = entry.message;
  if (entry.sql !== undefined) {
    message += `: ${entry.sql}`;
  }
  if (entry.params !== undefined) {
    message += `, 参数: ${JSON.stringify(entry.params)}`;
  }
  return message;
}
