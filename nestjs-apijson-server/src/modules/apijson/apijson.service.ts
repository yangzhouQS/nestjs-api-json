/**
 * APIJSON 主流水线编排服务（对齐官方 AbstractParser.parseResponse 时序）
 * parse -> verifyAccess(逐表) -> build -> execute(拓扑顺序/事务/缓存/APP JOIN) -> compose(官方响应)
 */

import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  RequestMethod,
  isQueryMethod,
  isUpdateMethod,
} from '@/core/protocol/request-method';
import { GlobalKeys, extractGlobalKeys } from '@/core/protocol/global-keys';
import { APIJSONError, ErrorCode } from '@/core/protocol/error-codes';
import { composeSuccess, appendPageInfo } from '@/core/protocol/response-composer';
import { parseRequest } from '@/core/parser/request-parser';
import { TableSpec, createEmptyTableSpec } from '@/core/parser/table-spec';
import {
  MemoryResultStore,
  resolveReferencePath,
  substituteReferenceParams,
  topologicalSortTables,
} from '@/core/parser/reference-resolver';
import { buildTableSQL, BuiltSQL, translateDeleteToFakeDelete } from '@/core/sql/sql-builder';
import { buildConditionSQL, BuildContext, parseConditionKey, SqlParam } from '@/core/sql/operator-registry';
import { parseColumnString } from '@/core/sql/column-parser';
import { DatabaseService } from '@/modules/database/database.service';
import { CacheService } from '@/modules/cache/cache.service';
import { AccessVerifierService } from '@/modules/metadata/access-verifier.service';
import { Visitor, VISITOR_UNKNOWN } from '@/modules/auth/visitor-context';

interface ExecutedTable {
  spec: TableSpec;
  rows: any[];
  total?: number;
}

/**
 * 汇总 COUNT 结果。FULL/OUTER/SIDE JOIN 的 UNION 模拟会返回两行计数（左段 + 右段无主表匹配的行），
 * 只取第一行会让 total 少算，因此对所有计数行求和；普通 COUNT 只有一行，结果不变
 */
function sumCountRows(rows: any[]): number {
  if (rows.length === 0) {
    return 0;
  }
  const isCountRow = (row: any) => row !== null && typeof row === 'object' && (row.total !== undefined || row.cnt !== undefined);
  if (!rows.every(isCountRow)) {
    return rows.length;
  }
  return rows.reduce((sum, row) => sum + Number(row.total ?? row.cnt ?? 0), 0);
}

@Injectable()
export class APIJSONService {
  private readonly logger = new Logger(APIJSONService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly cache: CacheService,
    private readonly verifier: AccessVerifierService,
  ) {}

  async handle(request: Record<string, any>, endpointMethod: RequestMethod, visitor: Visitor = VISITOR_UNKNOWN): Promise<Record<string, any>> {
    const requestCopy = { ...request };
    const globals = extractGlobalKeys(requestCopy);
    const parsed = parseRequest(requestCopy, endpointMethod, globals);

    if (parsed.tables.length === 0) {
      return composeSuccess({}, { format: globals.format });
    }

    const store = new MemoryResultStore();
    const hasWrite = parsed.tables.some((t) => this.specHasWrite(t));

    for (const spec of this.iterSpecs(parsed.tables)) {
      this.verifier.verifyAccess(spec, visitor);
      await this.verifier.applyOwnerFilter(spec, visitor);
      this.verifyJoinAccess(spec, visitor);
      this.verifySubqueryAccess(spec, visitor);
    }

    if (hasWrite) {
      return await this.database.runInTransaction(async (txQuery) => {
        const queryFn = (sql: string, params: SqlParam[]) => txQuery(sql, params);
        return this.executeRequest(parsed, globals, visitor, store, queryFn, true);
      });
    }
    const queryFn = async (sql: string, params: SqlParam[]) => this.database.query(sql, params);
    return await this.executeRequest(parsed, globals, visitor, store, queryFn, false);
  }

  private specHasWrite(spec: TableSpec): boolean {
    return isUpdateMethod(spec.method) || spec.children.some((c) => this.specHasWrite(c));
  }

  private *iterSpecs(tables: TableSpec[]): Generator<TableSpec> {
    for (const spec of tables) {
      yield spec;
      for (const child of spec.children) {
        yield* this.iterSpecs([child]);
      }
    }
  }

  /**
   * JOIN 副表执行前逐表鉴权（错误行为与直接请求该表一致，覆盖 APP JOIN 与 SQL JOIN）。
   * 副表会随主表一起返回多行数据，所以按主表的请求方法校验：
   * 否则“允许 get、禁止 gets”的表可以经 /gets 或 /heads 的 JOIN 被读出
   */
  private verifyJoinAccess(spec: TableSpec, visitor: Visitor): void {
    for (const join of spec.joins) {
      const joinSpec = createEmptyTableSpec({
        name: join.table,
        responseKey: join.table,
        path: `${spec.path}/@join/${join.table}`,
        method: spec.method,
      });
      this.verifier.verifyAccess(joinSpec, visitor);
    }
  }

  /**
   * @from 子查询执行前逐表鉴权（读请求与写请求都覆盖）。
   * 子查询只提供成员判断，推断能力不超过对目标表的单行读取，因此按 GET 角色列校验；
   * 不校验的话，无权限用户可以借 IN (SELECT ...) 对任意表做条件推理
   */
  private verifySubqueryAccess(spec: TableSpec, visitor: Visitor): void {
    const tables = new Set<string>();
    for (const subquery of spec.subqueries.values()) {
      tables.add(subquery.table);
    }
    // 兜底：直接扫描条件列表，不依赖解析期是否登记到 spec.subqueries
    for (const condition of spec.conditions) {
      if (condition.subquery) {
        tables.add(condition.subquery.table);
      }
    }
    for (const table of tables) {
      const subSpec = createEmptyTableSpec({
        name: table,
        responseKey: table,
        path: `${spec.path}/${table}`,
        method: RequestMethod.GET,
      });
      this.verifier.verifyAccess(subSpec, visitor);
    }
  }

  /** 统一 SQL 构建入口：注入子查询构建回调与数据库方言（@cast 映射） */
  private buildSpecSQL(spec: TableSpec): BuiltSQL {
    return buildTableSQL(spec, {
      buildSubquery: this.makeSubqueryBuilder(),
      databaseType: this.database.getDatabaseType(),
    });
  }

  private async executeRequest(
    parsed: ReturnType<typeof parseRequest>,
    globals: GlobalKeys,
    visitor: Visitor,
    store: MemoryResultStore,
    queryFn: (sql: string, params: SqlParam[]) => Promise<any>,
    inTransaction: boolean,
  ): Promise<Record<string, any>> {
    const results: Record<string, any> = {};
    const executed = new Map<string, ExecutedTable>();
    let tableIndex = 0;

    // 写前校验
    for (const spec of this.iterSpecs(parsed.tables)) {
      if (isUpdateMethod(spec.method)) {
        await this.verifier.verifyWrite(spec);
      }
    }

    // 拓扑排序（引用依赖）
    const ordered = topologicalSortTables(parsed.tables, (spec) => {
      const built = this.buildSpecSQL(spec);
      return built.params;
    });

    for (const spec of ordered) {
      tableIndex++;
      if (tableIndex > 200) {
        throw new APIJSONError(ErrorCode.OUT_OF_RANGE, '单请求 SQL 数量超过限制 200');
      }
      const result = await this.executeTable(spec, store, queryFn, visitor, inTransaction, globals);
      executed.set(spec.name, result);

      if (isUpdateMethod(spec.method)) {
        const affected = result.rows[0] ?? {};
        results[spec.responseKey] = {
          id: affected.id ?? null,
          count: affected.count ?? 0,
        };
      }
    }

    // 读结果组装
    for (const spec of ordered) {
      if (isUpdateMethod(spec.method)) {
        continue;
      }
      const result = executed.get(spec.name)!;

      if (spec.method === RequestMethod.HEAD || spec.method === RequestMethod.HEADS) {
        const total = sumCountRows(result.rows);
        if (spec.isArray) {
          results.total = total;
        } else {
          results[spec.name] = total;
        }
        continue;
      }

      if (spec.isArray && spec.responseKey !== spec.name) {
        // Table[] / [] 包装：items + 分页信息
        const items = result.rows.map((row) => ({ [spec.name]: row }));
        results['[]'] = items;
        if (spec.query !== 1) {
          appendPageInfo(results, { total: result.total ?? items.length, count: spec.count, page: spec.page }, true);
        }
      } else if (spec.isArray) {
        const items = result.rows.map((row) => ({ [spec.name]: row }));
        results['[]'] = items;
        if (spec.query !== 1) {
          appendPageInfo(results, { total: result.total ?? items.length, count: spec.count, page: spec.page }, true);
        }
      } else {
        results[spec.name] = result.rows[0] ?? null;
      }
    }

    return composeSuccess(results, { format: globals.format });
  }

  private async executeTable(
    spec: TableSpec,
    store: MemoryResultStore,
    queryFn: (sql: string, params: SqlParam[]) => Promise<any>,
    _visitor: Visitor,
    inTransaction: boolean,
    globals: GlobalKeys,
  ): Promise<ExecutedTable> {
    // 写操作数据引用解析（依赖前序表结果）
    if (spec.dataReferences.length > 0) {
      for (const ref of spec.dataReferences) {
        const value = resolveReferencePath(ref.path, store);
        const targets = Array.isArray(spec.data) ? spec.data : [spec.data];
        for (const row of targets) {
          if (row) {
            row[ref.column] = value;
          }
        }
      }
    }

    // 假删过滤先于 SQL 构建：注入 forcedWheres 后参与 WHERE 组装
    const fakeDelete = this.verifier.applyFakeDeleteFilter(spec);

    const built = this.buildSpecSQL(spec);
    let sql = built.sql;
    let params = substituteReferenceParams(built.params, store);

    // 假删转译：DELETE -> UPDATE SET deletedKey=deletedValue
    if (fakeDelete && spec.method === RequestMethod.DELETE) {
      sql = translateDeleteToFakeDelete(sql, fakeDelete.deletedKey, fakeDelete.deletedValue);
      params = [fakeDelete.deletedValue, ...params];
    }

    // 读缓存：仅对无结果变换特性（子表/APP JOIN/@json/@string/@trim）的纯查询开启，
    // 缓存键只含 SQL 与参数，带行变换的请求复用缓存会导致指令失效或子表数据泄漏
    const cacheable =
      isQueryMethod(spec.method) &&
      spec.cache !== 'RAM' &&
      !inTransaction &&
      spec.children.length === 0 &&
      spec.joins.every((j) => j.type !== 'APP') &&
      spec.jsonColumns.size === 0 &&
      spec.stringColumns.size === 0 &&
      spec.trimColumns.size === 0;
    const cacheKey = cacheable ? this.cacheKey(spec, sql, built.params) : null;
    let rows: any[] | null = null;
    if (cacheKey) {
      const cached = await this.cache.get(cacheKey);
      if (cached) {
        rows = cached.rows;
        if (cached.total !== undefined) {
          store.put(`/${spec.name}`, rows);
          return { spec, rows, total: cached.total };
        }
        store.put(`/${spec.name}`, rows);
        return { spec, rows };
      }
    }

    const raw = await queryFn(sql, params);
    const resultHeader = raw && typeof raw === 'object' && 'affectedRows' in raw ? raw : null;

    if (resultHeader) {
      // 多行插入：SQLite 返回末行 id，MySQL 语义返回首行 id（单语句自增连续）
      const batchRowCount = Array.isArray(spec.data) ? spec.data.length : 1;
      const firstInsertId =
        resultHeader.insertId !== 0 && batchRowCount > 1
          ? resultHeader.insertId - resultHeader.affectedRows + 1
          : resultHeader.insertId;
      const rows = [
        {
          id: firstInsertId !== 0 ? firstInsertId : this.extractWhereId(spec),
          count: resultHeader.affectedRows,
        },
      ];
      store.put(`/${spec.name}`, rows);
      // 写后按表前缀失效缓存（写路径提前返回，须在此处执行）
      await this.invalidateTableCache(spec.name);
      return { spec, rows };
    }

    rows = this.database.normalizeRows(raw);
    this.postProcessRows(spec, rows);
    store.put(`/${spec.name}`, rows);

    // @explain
    if (spec.explain) {
      try {
        const explainRows = await queryFn(`EXPLAIN ${sql}`, params);
        (rows as any).__explain = undefined;
        (spec as any).__explainResult = this.database.normalizeRows(explainRows);
      } catch {
        // EXPLAIN 失败忽略
      }
    }

    // APP JOIN 内存关联
    await this.executeAppJoins(spec, rows, store, queryFn);

    // 子表递归
    for (const child of spec.children) {
      this.verifier.verifyAccess(child, _visitor);
      const childResult = await this.executeTable(child, store, queryFn, _visitor, inTransaction, globals);
      this.attachChild(spec, rows, child, childResult.rows);
    }

    // 数组总数
    let total: number | undefined;
    if (spec.isArray && spec.query !== 1) {
      total = await this.executeCount(spec, store, queryFn);
    }

    if (cacheKey) {
      await this.cache.set(cacheKey, { rows, total }, 60_000);
    }

    // 写后缓存失效（按表前缀）
    if (isUpdateMethod(spec.method)) {
      await this.invalidateTableCache(spec.name);
    }

    return { spec, rows, total };
  }

  private async executeCount(
    spec: TableSpec,
    store: MemoryResultStore,
    queryFn: (sql: string, params: SqlParam[]) => Promise<any>,
  ): Promise<number> {
    const countSpec: TableSpec = {
      ...spec,
      order: [],
      query: 0,
      children: [],
      forcedWheres: spec.forcedWheres,
    };
    // 重置为 COUNT 语义：借由 sql-builder 的 forceCount 路径
    const countSpecTyped = Object.create(countSpec);
    countSpecTyped.method = spec.method === RequestMethod.GETS ? RequestMethod.HEADS : RequestMethod.HEAD;
    const built = this.buildSpecSQL(countSpecTyped);
    const params = substituteReferenceParams(built.params, store);
    const raw = await queryFn(built.sql, params);
    const rows = this.database.normalizeRows(raw);
    return sumCountRows(rows);
  }

  private async executeAppJoins(
    spec: TableSpec,
    mainRows: any[],
    store: MemoryResultStore,
    queryFn: (sql: string, params: SqlParam[]) => Promise<any>,
  ): Promise<void> {
    const appJoins = spec.joins.filter((j) => j.type === 'APP');
    if (appJoins.length === 0 || mainRows.length === 0) {
      return;
    }
    for (const join of appJoins) {
      const ids = [...new Set(mainRows.map((r) => r?.[join.mainField]).filter((v) => v !== undefined && v !== null))];
      if (ids.length === 0) {
        continue;
      }
      const placeholders = ids.map(() => '?').join(', ');
      const sql = `SELECT * FROM \`${join.table}\` WHERE \`${join.field}\` IN (${placeholders}) LIMIT 1000`;
      const raw = await queryFn(sql, ids);
      const joinRows = this.database.normalizeRows(raw);
      store.put(`/${join.table}`, joinRows);
      const bucket = new Map<any, any>();
      for (const row of joinRows) {
        const key = row?.[join.field];
        if (!bucket.has(key)) {
          bucket.set(key, row);
        }
      }
      for (const mainRow of mainRows) {
        mainRow[join.table] = bucket.get(mainRow?.[join.mainField]) ?? null;
      }
    }
  }

  private attachChild(spec: TableSpec, parentRows: any[], child: TableSpec, childRows: any[]): void {
    const key = child.responseKey;
    if (child.isArray) {
      const items = childRows.map((r) => ({ [child.name]: r }));
      for (const row of parentRows) {
        row[key] = items;
      }
    } else {
      for (const row of parentRows) {
        row[key] = childRows.find((r) => r !== null) ?? null;
      }
    }
  }

  private postProcessRows(spec: TableSpec, rows: any[]): void {
    for (const row of rows) {
      if (!row || typeof row !== 'object') {
        continue;
      }
      for (const col of spec.trimColumns) {
        if (typeof row[col] === 'string') {
          row[col] = row[col].trim();
        }
      }
      for (const col of spec.stringColumns) {
        if (row[col] !== undefined && row[col] !== null && typeof row[col] !== 'string') {
          row[col] = JSON.stringify(row[col]);
        }
      }
      for (const col of spec.jsonColumns) {
        if (typeof row[col] === 'string') {
          try {
            row[col] = JSON.parse(row[col]);
          } catch {
            // 保留原值
          }
        }
      }
    }
  }

  private extractWhereId(spec: TableSpec): any {
    const idCondition = spec.conditions.find((c) => c.column === 'id');
    if (!idCondition) {
      return null;
    }
    const value = idCondition.value;
    return value !== null && typeof value === 'object' && !Array.isArray(value) && '_reference' in value ? null : value;
  }

  private makeSubqueryBuilder() {
    return (sub: { table: string; where: Record<string, any>; columns?: string[] }): { sql: string; params: SqlParam[] } => {
      const ctx: BuildContext = { quote: '`' };
      const params: SqlParam[] = [];
      const parts: string[] = [];
      for (const [key, value] of Object.entries(sub.where ?? {})) {
        if (value === undefined) {
          continue;
        }
        const condition = parseConditionKey(key, value);
        if (condition) {
          const built = buildConditionSQL(condition, ctx);
          parts.push(built.sql);
          params.push(...built.params);
        }
      }
      const columns = sub.columns && sub.columns.length > 0 ? sub.columns.map((c) => `\`${c}\``).join(', ') : '*';
      const where = parts.length > 0 ? ` WHERE ${parts.join(' AND ')}` : '';
      return { sql: `SELECT ${columns} FROM \`${sub.table}\`${where}`, params };
    };
  }

  private cacheKey(spec: TableSpec, sql: string, params: SqlParam[]): string {
    const hash = createHash('md5').update(`${sql}|${JSON.stringify(params)}`).digest('hex').slice(0, 16);
    // query 参与 key：query=1 不产 total，避免命中缺 total 的缓存项
    return `${spec.name}:q${spec.query}:${hash}`;
  }

  private async invalidateTableCache(table: string): Promise<void> {
    try {
      await this.cache.delByPrefix(`${table}:`);
    } catch {
      // 缓存失效失败不影响主流程
    }
  }
}

