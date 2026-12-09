/**
 * APIJSON 官方 8 种请求方法及工具函数
 * 对齐 java-APIJSON RequestMethod.java
 */

export enum RequestMethod {
  GET = 'GET',
  HEAD = 'HEAD',
  GETS = 'GETS',
  HEADS = 'HEADS',
  POST = 'POST',
  PUT = 'PUT',
  DELETE = 'DELETE',
  CRUD = 'CRUD',
}

export const ALL_REQUEST_METHODS: RequestMethod[] = [
  RequestMethod.GET,
  RequestMethod.HEAD,
  RequestMethod.GETS,
  RequestMethod.HEADS,
  RequestMethod.POST,
  RequestMethod.PUT,
  RequestMethod.DELETE,
  RequestMethod.CRUD,
];

export function isGetMethod(method: RequestMethod, containPrivate = true): boolean {
  return method === RequestMethod.GET || (containPrivate && method === RequestMethod.GETS);
}

export function isHeadMethod(method: RequestMethod, containPrivate = true): boolean {
  return method === RequestMethod.HEAD || (containPrivate && method === RequestMethod.HEADS);
}

export function isQueryMethod(method: RequestMethod): boolean {
  return isGetMethod(method) || isHeadMethod(method);
}

export function isUpdateMethod(method: RequestMethod): boolean {
  return !isQueryMethod(method);
}

/** 浏览器可直接访问的公开方法 */
export function isPublicMethod(method: RequestMethod): boolean {
  return method === RequestMethod.GET || method === RequestMethod.HEAD;
}

export function fromMethodName(name: string): RequestMethod {
  const upper = (name || '').toUpperCase();
  return (ALL_REQUEST_METHODS as string[]).includes(upper) ? (upper as RequestMethod) : RequestMethod.GET;
}

/** 表级方法指令 -> RequestMethod（优先级：@get 系列 > @method） */
const METHOD_DIRECTIVE_MAP: Record<string, RequestMethod> = {
  '@get': RequestMethod.GET,
  '@gets': RequestMethod.GETS,
  '@head': RequestMethod.HEAD,
  '@heads': RequestMethod.HEADS,
  '@post': RequestMethod.POST,
  '@put': RequestMethod.PUT,
  '@delete': RequestMethod.DELETE,
  '@crud': RequestMethod.CRUD,
};

export function resolveTableMethod(tableObject: Record<string, any>, endpointMethod: RequestMethod): RequestMethod {
  for (const [directive, method] of Object.entries(METHOD_DIRECTIVE_MAP)) {
    if (tableObject[directive] != null) {
      return method;
    }
  }
  if (tableObject['@method'] != null) {
    try {
      return fromMethodName(String(tableObject['@method']));
    } catch {
      return endpointMethod;
    }
  }
  return endpointMethod;
}

/** 端点 HTTP 方法 + 数组形态 -> APIJSON 方法（对齐官方：GET + [] => GETS） */
export function resolveEndpointMethod(pathName: string, request: Record<string, any>): RequestMethod {
  const method = fromMethodName(pathName);
  const hasArrayKey = Object.keys(request).some((k) => k === '[]' || k.endsWith('[]'));
  switch (method) {
    case RequestMethod.GET:
      return hasArrayKey ? RequestMethod.GETS : RequestMethod.GET;
    case RequestMethod.HEAD:
      return hasArrayKey ? RequestMethod.HEADS : RequestMethod.HEAD;
    default:
      return method;
  }
}

/** 官方 Parser 限制常量（AbstractParser.java） */
export const ParserLimits = {
  MAX_QUERY_PAGE: 100,
  DEFAULT_QUERY_COUNT: 10,
  MAX_QUERY_COUNT: 100,
  MAX_UPDATE_COUNT: 10,
  MAX_SQL_COUNT: 200,
  MAX_OBJECT_COUNT: 5,
  MAX_ARRAY_COUNT: 5,
  MAX_QUERY_DEPTH: 5,
  MAX_COMBINE_DEPTH: 2,
  MAX_COMBINE_COUNT: 5,
  MAX_COMBINE_KEY_COUNT: 2,
  MAX_COMBINE_RATIO: 1.0,
  ALLOW_MISSING_KEY_4_COMBINE: true,
};
