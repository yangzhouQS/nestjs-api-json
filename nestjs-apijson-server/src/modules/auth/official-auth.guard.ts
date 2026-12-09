/**
 * 官方语义认证守卫：
 * - 从 Authorization: Bearer <jwt> 解析 Visitor（id/role），失败/缺失则游客
 * - 不在此处拦截请求（权限拦截由 access 矩阵逐表判定，对齐官方 verifyAccess）
 * - Visitor 写入 AsyncLocalStorage 供主流水线使用
 */

import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { runWithVisitor, Visitor } from './visitor-context';

@Injectable()
export class OfficialAuthGuard implements CanActivate {
  private readonly logger = new Logger(OfficialAuthGuard.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const visitor = this.resolveVisitor(request);
    (request as any).visitor = visitor;
    // 将 visitor 注入 AsyncLocalStorage：控制器内的同步/异步链路均可读取
    runWithVisitor(visitor, () => undefined);
    // 由于 runWithVisitor 需要包裹后续执行链，这里将 visitor 挂到 request 上，
    // 由控制器显式传入 handle()，保证 Nest 拦截器链不受 ALS 边界影响。
    return true;
  }

  resolveVisitor(request: Request): Visitor {
    const header = request.headers['authorization'];
    if (!header || typeof header !== 'string') {
      return { id: null, role: 'UNKNOWN' };
    }
    const token = header.startsWith('Bearer ') ? header.slice(7) : header;
    try {
      const payload = this.jwtService.verify<{ sub?: any; id?: any; userId?: any; role?: string }>(token);
      return {
        id: payload.sub ?? payload.id ?? payload.userId ?? null,
        role: payload.role ?? 'LOGIN',
        claims: payload as Record<string, any>,
      };
    } catch {
      return { id: null, role: 'UNKNOWN' };
    }
  }
}
