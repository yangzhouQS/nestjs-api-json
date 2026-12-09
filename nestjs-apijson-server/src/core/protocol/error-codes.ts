/**
 * APIJSON 官方错误码体系
 * 对齐 java-APIJSON JSONResponse.java CODE_* 常量
 */

export const ErrorCode = {
  SUCCESS: 200,
  UNSUPPORTED_ENCODING: 400,
  ILLEGAL_ACCESS: 401,
  UNSUPPORTED_OPERATION: 403,
  NOT_FOUND: 404,
  ILLEGAL_ARGUMENT: 406,
  NOT_LOGGED_IN: 407,
  TIME_OUT: 408,
  CONFLICT: 409,
  CONDITION_ERROR: 412,
  UNSUPPORTED_TYPE: 415,
  OUT_OF_RANGE: 416,
  NULL_POINTER: 417,
  SERVER_ERROR: 500,
} as const;

export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

const DEFAULT_MESSAGES: Record<number, string> = {
  [ErrorCode.SUCCESS]: 'success',
  [ErrorCode.UNSUPPORTED_ENCODING]: '编码错误',
  [ErrorCode.ILLEGAL_ACCESS]: '权限错误',
  [ErrorCode.UNSUPPORTED_OPERATION]: '禁止操作',
  [ErrorCode.NOT_FOUND]: '未找到',
  [ErrorCode.ILLEGAL_ARGUMENT]: '参数错误',
  [ErrorCode.NOT_LOGGED_IN]: '未登录',
  [ErrorCode.TIME_OUT]: '超时',
  [ErrorCode.CONFLICT]: '重复，已存在',
  [ErrorCode.CONDITION_ERROR]: '条件错误',
  [ErrorCode.UNSUPPORTED_TYPE]: '类型错误',
  [ErrorCode.OUT_OF_RANGE]: '超出范围',
  [ErrorCode.NULL_POINTER]: '对象为空',
  [ErrorCode.SERVER_ERROR]: '服务器内部错误',
};

export function defaultErrorMessage(code: number): string {
  return DEFAULT_MESSAGES[code] || '未知错误';
}

/**
 * APIJSON 业务异常：携带官方错误码
 * 过滤器统一输出官方格式 { code, msg }
 */
export class APIJSONError extends Error {
  readonly code: number;
  readonly detail?: any;

  constructor(code: number, message?: string, detail?: any) {
    super(message || defaultErrorMessage(code));
    this.name = 'APIJSONError';
    this.code = code;
    this.detail = detail;
  }
}

export function errNotLoggedIn(message?: string): APIJSONError {
  return new APIJSONError(ErrorCode.NOT_LOGGED_IN, message || '游客不允许该操作，请登录后重试！');
}

export function errForbidden(message?: string): APIJSONError {
  return new APIJSONError(ErrorCode.UNSUPPORTED_OPERATION, message || '没有访问权限！');
}

export function errIllegalArgument(message: string, detail?: any): APIJSONError {
  return new APIJSONError(ErrorCode.ILLEGAL_ARGUMENT, message, detail);
}

export function errNotFound(message: string): APIJSONError {
  return new APIJSONError(ErrorCode.NOT_FOUND, message);
}

export function errConditionError(message: string): APIJSONError {
  return new APIJSONError(ErrorCode.CONDITION_ERROR, message);
}

export function errConflict(message: string): APIJSONError {
  return new APIJSONError(ErrorCode.CONFLICT, message);
}

export function errOutOfRange(message: string): APIJSONError {
  return new APIJSONError(ErrorCode.OUT_OF_RANGE, message);
}
