/**
 * 引用赋值解析器
 * 路径语法（对齐官方）：
 *   /Table/field        单值引用（取首行）
 *   []/Table/field      数组引用（取全部行，用于 key{}@ IN 条件）
 *   /Table/0/field      下标引用
 * 依赖图拓扑排序：无引用表先行，被引用表完成后释放依赖表；成环抛 412
 */

import { errConditionError, errNotFound } from '../protocol/error-codes';
import { TableSpec } from '../parser/table-spec';
import { isReferenceParam, SqlParam } from '../sql/operator-registry';

export interface QueryResultStore {
  /** path -> 行数组（单表也存数组，取值时按需取首行） */
  get(path: string): any[] | undefined;
  put(path: string, rows: any[]): void;
}

export class MemoryResultStore implements QueryResultStore {
  private store = new Map<string, any[]>();
  get(path: string): any[] | undefined {
    return this.store.get(path);
  }
  put(path: string, rows: any[]): void {
    this.store.set(path, rows);
  }
}

/** 解析引用路径取值 */
export function resolveReferencePath(path: string, store: QueryResultStore): any {
  const normalized = path.replace(/^\/+/, '/');
  const arrayMatch = normalized.match(/^(\[\])\/([A-Za-z_][A-Za-z0-9_]*)\/([A-Za-z_][A-Za-z0-9_]*)$/);
  if (arrayMatch) {
    const [, , tableName, fieldName] = arrayMatch;
    const rows = store.get(`/${tableName}`) ?? store.get(`/${tableName}[]`);
    if (!rows) {
      throw errNotFound(`引用的表 ${tableName} 尚未查询或不存在`);
    }
    return rows.map((r) => r?.[fieldName]).filter((v) => v !== undefined);
  }

  const indexMatch = normalized.match(/^\/([A-Za-z_][A-Za-z0-9_]*)\/(\d+)\/([A-Za-z_][A-Za-z0-9_]*)$/);
  if (indexMatch) {
    const [, tableName, index, fieldName] = indexMatch;
    const rows = store.get(`/${tableName}`) ?? store.get(`/${tableName}[]`);
    if (!rows) {
      throw errNotFound(`引用的表 ${tableName} 尚未查询或不存在`);
    }
    return rows[Number(index)]?.[fieldName];
  }

  const singleMatch = normalized.match(/^\/([A-Za-z_][A-Za-z0-9_]*)\/([A-Za-z_][A-Za-z0-9_]*)$/);
  if (singleMatch) {
    const [, tableName, fieldName] = singleMatch;
    const rows = store.get(`/${tableName}`) ?? store.get(`/${tableName}[]`);
    if (!rows) {
      throw errNotFound(`引用的表 ${tableName} 尚未查询或不存在`);
    }
    if (rows.length === 0) {
      throw errConditionError(`引用的表 ${tableName} 无数据，无法解析 /${tableName}/${fieldName}`);
    }
    return rows[0]?.[fieldName];
  }

  throw errConditionError(`引用路径不合法：${path}`);
}

/** 提取一张表的条件引用依赖表名 */
export function extractTableDependencies(spec: TableSpec): Set<string> {
  const deps = new Set<string>();
  const collectFromParams = (params: SqlParam[]) => {
    for (const p of params) {
      if (isReferenceParam(p)) {
        const tableName = extractTableNameFromPath(p._reference);
        if (tableName) {
          deps.add(tableName);
        }
      }
    }
  };
  for (const ref of spec.dataReferences) {
    const tableName = extractTableNameFromPath(ref.path);
    if (tableName) {
      deps.add(tableName);
    }
  }
  return deps;
}

export function extractTableNameFromPath(path: string): string | null {
  const m = path.match(/^(?:\[\])?\/([A-Za-z_][A-Za-z0-9_]*)/);
  return m ? m[1] : null;
}

/** 依赖表名是否就是 spec 自身（自引用按数组主表处理，暂不允许） */
export function topologicalSortTables(
  specs: TableSpec[],
  builtParamsOf: (spec: TableSpec) => SqlParam[],
): TableSpec[] {
  const nameSet = new Set(specs.map((s) => s.name));
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  const specByName = new Map(specs.map((s) => [s.name, s]));

  for (const spec of specs) {
    const deps = new Set<string>();
    for (const p of builtParamsOf(spec)) {
      if (isReferenceParam(p)) {
        const dep = extractTableNameFromPath(p._reference);
        if (dep && dep !== spec.name) {
          deps.add(dep);
        }
      }
    }
    for (const ref of spec.dataReferences) {
      const dep = extractTableNameFromPath(ref.path);
      if (dep && dep !== spec.name) {
        deps.add(dep);
      }
    }
    const external = [...deps].filter((d) => nameSet.has(d));
    indegree.set(spec.name, external.length);
    for (const dep of external) {
      dependents.set(dep, [...(dependents.get(dep) ?? []), spec.name]);
    }
  }

  const queue = specs.filter((s) => (indegree.get(s.name) ?? 0) === 0).map((s) => s.name);
  const ordered: TableSpec[] = [];
  let guard = 0;
  while (queue.length > 0) {
    const name = queue.shift()!;
    ordered.push(specByName.get(name)!);
    guard++;
    if (guard > specs.length + 1) {
      break;
    }
    for (const next of dependents.get(name) ?? []) {
      const d = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, d);
      if (d === 0) {
        queue.push(next);
      }
    }
  }

  if (ordered.length !== specs.length) {
    throw errConditionError('引用赋值存在循环依赖，无法确定查询顺序');
  }
  return ordered;
}

/** 将参数中的引用占位替换为解析值（新数组） */
export function substituteReferenceParams(params: SqlParam[], store: QueryResultStore): SqlParam[] {
  return params.map((p) => {
    if (isReferenceParam(p)) {
      return resolveReferencePath(p._reference, store);
    }
    return p;
  });
}
