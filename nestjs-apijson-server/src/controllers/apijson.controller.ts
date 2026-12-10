/**
 * APIJSON 官方端点控制器（对齐官方路径 /get /head /gets /heads /post /put /delete /crud）
 * - POST body 即 APIJSON 请求 JSON
 * - GET /get、/gets 支持查询参数简写（浏览器可直连，对齐官方 isPublicMethod 语义）
 * - 响应为官方格式：表结果置顶层 + code/msg
 */

import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiTags } from '@nestjs/swagger';
import { randomBytes } from 'node:crypto';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { resolveEndpointMethod } from '@/core/protocol/request-method';
import { OfficialAuthGuard } from '@/modules/auth/official-auth.guard';
import { Visitor } from '@/modules/auth/visitor-context';
import { APIJSONService } from '@/modules/apijson/apijson.service';
import { runWithRequestId } from '@/common/logging/request-context';

@ApiTags('APIJSON')
@Controller()
@UseGuards(OfficialAuthGuard)
export class APIJSONController {
  constructor(
    private readonly apijsonService: APIJSONService,
    private readonly jwtService: JwtService,
  ) {}

  @Post('get')
  @HttpCode(HttpStatus.OK)
  async postGet(
    @Body() request: Record<string, any>,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<Record<string, any>> {
    return this.handle(request, 'get', req, res);
  }

  @Get('get')
  @HttpCode(HttpStatus.OK)
  async getGet(
    @Query() query: Record<string, any>,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<Record<string, any>> {
    const { table, id, column, where } = query ?? {};
    if (!table) {
      return { code: 400, msg: 'GET 查询参数缺少 table' };
    }
    const tableQuery: Record<string, any> = {};
    if (id) {
      tableQuery.id = /^\d+$/.test(id) ? Number(id) : id;
    }
    if (column) {
      tableQuery['@column'] = column;
    }
    this.mergeWhere(tableQuery, where);
    for (const [k, v] of Object.entries(this.pickExtraQuery(query))) {
      if (tableQuery[k] === undefined) {
        tableQuery[k] = this.coerceQueryValue(v);
      }
    }
    return this.handle({ [table]: tableQuery }, 'get', req, res);
  }

  @Post('gets')
  @HttpCode(HttpStatus.OK)
  async postGets(
    @Body() request: Record<string, any>,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<Record<string, any>> {
    return this.handle(request, 'gets', req, res);
  }

  @Get('gets')
  @HttpCode(HttpStatus.OK)
  async getGets(
    @Query() query: Record<string, any>,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<Record<string, any>> {
    const { table, count, page, order, where } = query ?? {};
    if (!table) {
      return { code: 400, msg: 'GET 查询参数缺少 table' };
    }
    const tableQuery: Record<string, any> = {};
    if (count) {
      tableQuery.count = Number(count);
    }
    if (page) {
      tableQuery.page = Number(page);
    }
    if (order) {
      tableQuery['@order'] = order;
    }
    this.mergeWhere(tableQuery, where);
    for (const [k, v] of Object.entries(this.pickExtraQuery(query))) {
      if (tableQuery[k] === undefined) {
        tableQuery[k] = this.coerceQueryValue(v);
      }
    }
    return this.handle({ [`${table}[]`]: tableQuery }, 'gets', req, res);
  }

  @Post('head')
  @HttpCode(HttpStatus.OK)
  async postHead(
    @Body() request: Record<string, any>,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<Record<string, any>> {
    return this.handle(request, 'head', req, res);
  }

  @Post('heads')
  @HttpCode(HttpStatus.OK)
  async postHeads(
    @Body() request: Record<string, any>,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<Record<string, any>> {
    return this.handle(request, 'heads', req, res);
  }

  @Post('post')
  @HttpCode(HttpStatus.OK)
  async postPost(
    @Body() request: Record<string, any>,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<Record<string, any>> {
    return this.handle(request, 'post', req, res);
  }

  @Post('put')
  @HttpCode(HttpStatus.OK)
  async postPut(
    @Body() request: Record<string, any>,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<Record<string, any>> {
    return this.handle(request, 'put', req, res);
  }

  @Post('delete')
  @HttpCode(HttpStatus.OK)
  async postDelete(
    @Body() request: Record<string, any>,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<Record<string, any>> {
    return this.handle(request, 'delete', req, res);
  }

  @Post('crud')
  @HttpCode(HttpStatus.OK)
  async postCrud(
    @Body() request: Record<string, any>,
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: ExpressResponse,
  ): Promise<Record<string, any>> {
    return this.handle(request, 'crud', req, res);
  }

  private async handle(
    request: Record<string, any>,
    pathName: string,
    req?: ExpressRequest,
    res?: ExpressResponse,
  ): Promise<Record<string, any>> {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      return { code: 400, msg: '请求体必须是 JSON 对象' };
    }
    const method = resolveEndpointMethod(pathName, request);
    const visitor = this.resolveVisitor(req);
    const requestId = randomBytes(8).toString('hex');
    if (res) {
      res.setHeader('X-Apijson-Request-Id', requestId);
    }
    return runWithRequestId(requestId, () => this.apijsonService.handle(request, method, visitor));
  }

  private resolveVisitor(req?: ExpressRequest): Visitor {
    const header = req?.headers?.['authorization'];
    if (!header || typeof header !== 'string') {
      return { id: null, role: 'UNKNOWN' };
    }
    const token = header.startsWith('Bearer ') ? header.slice(7) : header;
    try {
      const payload = this.jwtService.verify<{ sub?: any; id?: any; userId?: any; role?: string }>(token);
      return { id: payload.sub ?? payload.id ?? payload.userId ?? null, role: payload.role ?? 'LOGIN' };
    } catch {
      return { id: null, role: 'UNKNOWN' };
    }
  }

  private mergeWhere(tableQuery: Record<string, any>, where?: string): void {
    if (!where) {
      return;
    }
    try {
      const whereObj = JSON.parse(where);
      if (whereObj && typeof whereObj === 'object') {
        Object.assign(tableQuery, whereObj);
      }
    } catch {
      // 保持简单：非法 JSON 忽略（对齐旧版宽松行为）
    }
  }

  private pickExtraQuery(query: Record<string, any>): Record<string, any> {
    const excluded = new Set(['table', 'id', 'column', 'where', 'count', 'page', 'order']);
    return Object.fromEntries(Object.entries(query ?? {}).filter(([k]) => !excluded.has(k)));
  }

  private coerceQueryValue(v: any): any {
    if (v === 'true') {
      return true;
    }
    if (v === 'false') {
      return false;
    }
    if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) {
      return Number(v);
    }
    return v;
  }
}
