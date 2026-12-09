/**
 * 官方响应格式组装器
 * 对齐 java-APIJSON JSONResponse：表结果置于顶层 + code/msg
 * GETS/HEADS 自动附带分页信息 total/count/page/info
 */

import { ErrorCode, defaultErrorMessage } from './error-codes';

export interface PageSummary {
  total: number;
  count: number;
  page: number;
}

export interface ComposeOptions {
  explainResult?: any;
  format?: boolean;
  debug?: Record<string, any>;
}

export function composeSuccess(results: Record<string, any>, options: ComposeOptions = {}): Record<string, any> {
  const response: Record<string, any> = { ...results };
  response.code = ErrorCode.SUCCESS;
  response.msg = defaultErrorMessage(ErrorCode.SUCCESS);
  if (options.explainResult !== undefined && options.explainResult !== null) {
    response['@explain'] = options.explainResult;
  }
  if (options.format) {
    response.ok = true;
  }
  if (options.debug) {
    Object.assign(response, options.debug);
  }
  return response;
}

export function composeError(code: number, message: string, debug?: Record<string, any>): Record<string, any> {
  const response: Record<string, any> = {
    code,
    msg: message || defaultErrorMessage(code),
  };
  if (debug) {
    Object.assign(response, debug);
  }
  return response;
}

/** 数组查询分页信息：[]/total、[]/count、[]/page、info */
export function appendPageInfo(
  results: Record<string, any>,
  summary: PageSummary,
  withInfo: boolean,
): Record<string, any> {
  results.total = summary.total;
  results.count = summary.count;
  results.page = summary.page;
  if (withInfo) {
    results.info = {
      total: summary.total,
      count: summary.count,
      page: summary.page,
      pages: summary.count > 0 ? Math.ceil(summary.total / summary.count) : 0,
    };
  }
  return results;
}
