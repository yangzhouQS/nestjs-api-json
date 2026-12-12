/**
 * 权限验证服务：对齐官方 AbstractVerifier.verifyAccess / verifyRequest / verifyRepeat
 * - verifyAccess：access 矩阵逐表强制校验（fail-closed，未配置/空角色一律拒绝）；未登录且需要 LOGIN+ 时抛 407，否则 403
 * - verifyRole：@role 显式声明校验（角色不足即拒绝）
 * - applyOwnerFilter：OWNER 场景自动注入 userId = visitor.id 行级过滤
 * - verifyWrite：request 表 Structure 预校验（NECESSARY/DISALLOW）+ UNIQUE 查重
 * - applyFakeDelete：假删 SELECT/UPDATE 过滤与 DELETE 转译注入
 * - @raw 指令仅 OWNER 与 ADMIN 可用（低于 OWNER 抛 403）
 */

import { Injectable, Logger } from '@nestjs/common';
import { RequestMethod } from '@/core/protocol/request-method';
import { ErrorCode, errConflict, errForbidden, errIllegalArgument, errNotLoggedIn } from '@/core/protocol/error-codes';
import { isRoleAtLeast } from '@/core/protocol/global-keys';
import { isSafeColumnName } from '@/core/sql/operator-registry';
import { TableSpec } from '@/core/parser/table-spec';
import { MetadataService, RequestStructure } from './metadata.service';
import { getCurrentVisitor, Visitor } from '../auth/visitor-context';
import { DatabaseService } from '../database/database.service';

@Injectable()
export class AccessVerifierService {
  private readonly logger = new Logger(AccessVerifierService.name);

  constructor(
    private readonly metadata: MetadataService,
    private readonly database: DatabaseService,
  ) {}

  /** 逐表强制权限校验（主流水线接入点，fail-closed） */
  verifyAccess(spec: TableSpec, visitor: Visitor = getCurrentVisitor()): void {
    const table = spec.name;
    const method = spec.method;

    // access 配置不可用：拒绝所有请求（含 ADMIN）
    if (this.metadata.isAccessUnavailable()) {
      const unavailableMsg = this.metadata.accessUnavailableMessage;
      throw visitor.id === null ? errNotLoggedIn(unavailableMsg) : errForbidden(unavailableMsg);
    }

    const allowed = this.metadata.getAllowedRoles(table, method);
    if (allowed.length === 0) {
      // fail-closed：不在 access 表或角色列为空（[]/NULL/非法 JSON）一律拒绝
      const configured = this.metadata.getAccessEntry(table) !== undefined;
      const message = configured
        ? visitor.id === null
          ? `游客不允许访问表 ${table} 的 ${method} 操作`
          : `角色 ${visitor.role} 不允许访问表 ${table} 的 ${method} 操作`
        : `表 ${table} 未配置访问权限`;
      throw visitor.id === null ? errNotLoggedIn(message) : errForbidden(message);
    }

    // @role 显式声明：访问者角色必须不低于声明角色，且声明角色必须在允许列表内
    if (spec.role && spec.role !== 'UNKNOWN') {
      if (!isRoleAtLeast(visitor.role, spec.role)) {
        throw visitor.id === null
          ? errNotLoggedIn(`访问表 ${table} 需要至少 ${spec.role} 角色`)
          : errForbidden(`访问表 ${table} 需要至少 ${spec.role} 角色`);
      }
    }

    // @raw 仅 OWNER 与 ADMIN 可用
    if (spec.rawKeys.size > 0 && !isRoleAtLeast(visitor.role, 'OWNER')) {
      throw errForbidden(`角色 ${visitor.role} 不允许使用 @raw 指令`);
    }

    const granted = allowed.includes(visitor.role);
    if (granted) {
      return;
    }

    // 未登录但允许列表含 LOGIN+：视为未登录错误；否则权限不足
    const needsLogin = allowed.some((r) => isRoleAtLeast(r, 'LOGIN'));
    if (visitor.id === null && needsLogin) {
      throw errNotLoggedIn(`游客不允许访问表 ${table} 的 ${method} 操作`);
    }
    throw errForbidden(`角色 ${visitor.role} 不允许访问表 ${table} 的 ${method} 操作`);
  }

  /** OWNER 行级过滤：表含 userId 列且访问者角色为 OWNER 以下时按 @role=OWNER 注入 */
  async applyOwnerFilter(spec: TableSpec, visitor: Visitor = getCurrentVisitor()): Promise<void> {
    if (spec.role !== 'OWNER' || visitor.id === null) {
      return;
    }
    await this.metadata.ensureTableColumns(spec.name);
    const userIdKey = this.guessUserIdKey(spec);
    if (userIdKey) {
      spec.forcedWheres.push({ sql: `\`${userIdKey}\` = ?`, params: [visitor.id] });
    }
  }

  private guessUserIdKey(spec: TableSpec): string | null {
    // 表结构已知且没有 userId 列时，行归属过滤不适用，直接跳过（避免拼出不存在的列导致 SQL 错误）
    const columns = this.metadata.getTableColumns(spec.name);
    if (columns && !columns.has('userId')) {
      return null;
    }
    if (spec.data && !Array.isArray(spec.data) && spec.data['userId'] !== undefined) {
      return 'userId';
    }
    for (const c of spec.conditions) {
      if (c.column === 'userId') {
        return null; // 已有显式条件，不重复注入
      }
    }
    return 'userId';
  }

  /** 写操作预校验：Structure NECESSARY/DISALLOW + UNIQUE 查重 */
  async verifyWrite(spec: TableSpec): Promise<void> {
    const structure = this.metadata.getRequestStructure(spec.name);
    if (!structure) {
      return;
    }
    const methodKey = spec.method === RequestMethod.POST ? 'INSERT' : spec.method === RequestMethod.PUT ? 'UPDATE' : 'DELETE';
    const config = structure[methodKey as keyof RequestStructure] as
      | { NECESSARY?: string[]; DISALLOW?: string[]; UNIQUE?: string[] }
      | undefined;
    if (!config) {
      return;
    }

    const rows = Array.isArray(spec.data) ? spec.data : spec.data ? [spec.data] : [];
    const inputKeys = new Set<string>();
    rows.forEach((r) => Object.keys(r ?? {}).forEach((k) => inputKeys.add(k)));

    if (config.DISALLOW?.length) {
      const violated = config.DISALLOW.filter((k) => inputKeys.has(k));
      if (violated.length > 0) {
        throw errIllegalArgument(`字段不允许传入：${violated.join(', ')}`);
      }
    }
    if (config.NECESSARY?.length) {
      const missing = config.NECESSARY.filter((k) => !inputKeys.has(k));
      if (missing.length > 0) {
        throw errIllegalArgument(`缺少必填字段：${missing.join(', ')}`);
      }
    }
    if (config.UNIQUE?.length && spec.method === RequestMethod.POST) {
      for (const row of rows) {
        for (const key of config.UNIQUE) {
          if (row?.[key] === undefined) {
            continue;
          }
          await this.verifyRepeat(spec.name, key, row[key]);
        }
      }
    }
  }

  async verifyRepeat(table: string, key: string, value: any, exceptId?: any): Promise<void> {
    const sql = exceptId !== undefined
      ? `SELECT COUNT(*) AS cnt FROM \`${table}\` WHERE \`${key}\` = ? AND \`id\` != ?`
      : `SELECT COUNT(*) AS cnt FROM \`${table}\` WHERE \`${key}\` = ?`;
    const params = exceptId !== undefined ? [value, exceptId] : [value];
    try {
      const result = await this.database.query(sql, params);
      const rows = this.database.normalizeRows(result);
      const cnt = Number(rows?.[0]?.cnt ?? 0);
      if (cnt > 0) {
        throw errConflict(`表 ${table} 字段 ${key} 的值 ${JSON.stringify(value)} 已存在`);
      }
    } catch (e: any) {
      if (e?.code === ErrorCode.CONFLICT) {
        throw e;
      }
      this.logger.warn(`verifyRepeat 查询失败（忽略）：${e?.message}`);
    }
  }

  /** 假删：查询/更新注入过滤条件；DELETE 标记转译（SQL 构建后调用 translateDeleteToFakeDelete） */
  applyFakeDeleteFilter(spec: TableSpec): { deletedKey: string; deletedValue: any } | undefined {
    const config = this.metadata.getFakeDeleteConfig(spec.name);
    if (!config) {
      return undefined;
    }
    // 标记列名来自 access 表配置，会被拼进 WHERE 与 UPDATE SET 的标识符位置，必须过白名单
    if (!isSafeColumnName(String(config.deletedKey))) {
      throw errIllegalArgument(`表 ${spec.name} 的假删标记列名不合法：${config.deletedKey}`);
    }
    if (spec.method !== RequestMethod.DELETE && spec.method !== RequestMethod.POST) {
      spec.forcedWheres.push({
        sql: `(\`${config.deletedKey}\` IS NULL OR \`${config.deletedKey}\` != ?)`,
        params: [config.deletedValue],
      });
    }
    return spec.method === RequestMethod.DELETE ? config : undefined;
  }
}
