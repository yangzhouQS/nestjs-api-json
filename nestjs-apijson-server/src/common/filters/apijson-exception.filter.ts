/**
 * APIJSON 异常过滤器：输出官方错误格式 { code, msg }
 * 对齐 JSONResponse CODE_*：业务错误 HTTP 200 + body code；服务器内部错误 HTTP 500
 */

import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { APIJSONError, ErrorCode, defaultErrorMessage } from '@/core/protocol/error-codes';

const HTTP_STATUS_BY_CODE: Record<number, number> = {
  [ErrorCode.SUCCESS]: HttpStatus.OK,
  [ErrorCode.UNSUPPORTED_ENCODING]: HttpStatus.OK,
  [ErrorCode.ILLEGAL_ACCESS]: HttpStatus.OK,
  [ErrorCode.UNSUPPORTED_OPERATION]: HttpStatus.OK,
  [ErrorCode.NOT_FOUND]: HttpStatus.OK,
  [ErrorCode.ILLEGAL_ARGUMENT]: HttpStatus.OK,
  [ErrorCode.NOT_LOGGED_IN]: HttpStatus.OK,
  [ErrorCode.TIME_OUT]: HttpStatus.OK,
  [ErrorCode.CONFLICT]: HttpStatus.OK,
  [ErrorCode.CONDITION_ERROR]: HttpStatus.OK,
  [ErrorCode.UNSUPPORTED_TYPE]: HttpStatus.OK,
  [ErrorCode.OUT_OF_RANGE]: HttpStatus.OK,
  [ErrorCode.NULL_POINTER]: HttpStatus.OK,
  [ErrorCode.SERVER_ERROR]: HttpStatus.INTERNAL_SERVER_ERROR,
};

@Catch()
export class APIJSONExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(APIJSONExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let code: number = ErrorCode.SERVER_ERROR;
    let msg = defaultErrorMessage(ErrorCode.SERVER_ERROR);
    let debug: Record<string, any> | undefined;

    if (exception instanceof APIJSONError) {
      code = exception.code;
      msg = exception.message;
      if (exception.detail !== undefined) {
        debug = { detail: exception.detail };
      }
    } else if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const message = typeof body === 'string' ? body : ((body as any)?.message ?? exception.message);
      code = this.mapHttpStatus(status, message);
      msg = typeof message === 'string' ? message : JSON.stringify(message);
    } else if (exception instanceof Error) {
      msg = exception.message;
    }

    const httpStatus = HTTP_STATUS_BY_CODE[code] ?? HttpStatus.OK;
    if (httpStatus === HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(`${request.method} ${request.url} -> ${code}`, exception instanceof Error ? exception.stack : undefined);
    } else {
      this.logger.warn(`${request.method} ${request.url} -> ${code} ${msg}`);
    }

    const payload: Record<string, any> = { code, msg };
    if (debug) {
      payload.debug = debug;
    }
    response.status(httpStatus).json(payload);
  }

  private mapHttpStatus(status: number, message: any): number {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return typeof message === 'string' && message.includes('JSON')
          ? ErrorCode.UNSUPPORTED_ENCODING
          : ErrorCode.ILLEGAL_ARGUMENT;
      case HttpStatus.UNAUTHORIZED:
        return ErrorCode.NOT_LOGGED_IN;
      case HttpStatus.FORBIDDEN:
        return ErrorCode.UNSUPPORTED_OPERATION;
      case HttpStatus.NOT_FOUND:
        return ErrorCode.NOT_FOUND;
      case HttpStatus.REQUEST_TIMEOUT:
        return ErrorCode.TIME_OUT;
      case HttpStatus.CONFLICT:
        return ErrorCode.CONFLICT;
      default:
        return ErrorCode.SERVER_ERROR;
    }
  }
}
