/**
 * Nest LoggerService 桥接实现：把各级别服务日志转给统一日志出口（经 recordLog 自动附带 requestId）
 */

import { LoggerService } from '@nestjs/common';
import { inspect } from 'node:util';
import { recordLog } from './server-log';

type EntryLevel = 'log' | 'warn' | 'error' | 'debug';

/** 实现 Nest LoggerService 的应用级日志桥接器 */
export class BridgeLogger implements LoggerService {
  log(message: any, ...optionalParams: any[]): void {
    this.record('log', message, optionalParams);
  }

  error(message: any, ...optionalParams: any[]): void {
    this.record('error', message, optionalParams);
  }

  warn(message: any, ...optionalParams: any[]): void {
    this.record('warn', message, optionalParams);
  }

  debug(message: any, ...optionalParams: any[]): void {
    this.record('debug', message, optionalParams);
  }

  verbose(message: any, ...optionalParams: any[]): void {
    this.record('debug', message, optionalParams);
  }

  fatal(message: any, ...optionalParams: any[]): void {
    this.record('error', message, optionalParams);
  }

  private record(level: EntryLevel, message: any, optionalParams: any[]): void {
    // Logger 实例调用时会把 context 追加为最后一个参数（error 为 stack, context）
    const params = [...optionalParams];
    const last = params[params.length - 1];
    const scope = typeof last === 'string' ? params.pop() : '';
    const extras = params.filter((p) => p !== undefined).map((p) => stringify(p));
    const text = [stringify(message), ...extras].filter((s) => s.length > 0).join(' ');
    recordLog({ time: Date.now(), level, scope, message: text });
  }
}

function stringify(value: any): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value === undefined || value === null) {
    return '';
  }
  return inspect(value, { depth: 5 });
}
