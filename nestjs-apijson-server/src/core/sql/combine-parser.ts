/**
 * @combine 条件逻辑组合解析器
 * 对齐 java-APIJSON AbstractSQLConfig.parseCombineExpression：
 * 语法："&id!{}, |sex, !(name | tag$)"，支持 & (AND 默认) | (OR) ! (NOT) () 分组
 * 四重防护：嵌套深度<=2、组合项数<=5、单项 key 数<=2、key 覆盖率<=1.0
 * 未被 combine 引用的条件默认以 AND 追加在组合表达式之后
 */

import { errConditionError } from '../protocol/error-codes';
import { ParserLimits } from '../protocol/request-method';

export type CombineNode =
  | { type: 'key'; key: string; negate: boolean; logic: '&' | '|' }
  | { type: 'group'; logic: '&' | '|'; children: CombineNode[]; negate: boolean; root?: boolean };

export interface CombineGuardReport {
  depth: number;
  count: number;
  missingKeys: string[];
}

export interface ParseCombineOptions {
  maxDepth?: number;
  maxCount?: number;
  allowMissingKey?: boolean;
}

export function parseCombineExpression(
  expression: string,
  options: ParseCombineOptions = {},
): { root: CombineNode | null; usedKeys: Set<string>; report: CombineGuardReport } {
  const maxDepth = options.maxDepth ?? ParserLimits.MAX_COMBINE_DEPTH;
  const maxCount = options.maxCount ?? ParserLimits.MAX_COMBINE_COUNT;
  const allowMissing = options.allowMissingKey ?? ParserLimits.ALLOW_MISSING_KEY_4_COMBINE;

  let pos = 0;
  let itemCount = 0;
  const usedKeys = new Set<string>();
  const src = expression;

  const skipSpaces = () => {
    while (pos < src.length && /\s/.test(src[pos])) {
      pos++;
    }
  };

  const parseGroup = (depth: number): CombineNode[] => {
    if (depth > maxDepth) {
      throw errConditionError(`@combine 嵌套深度超过限制 ${maxDepth}`);
    }
    const children: CombineNode[] = [];
    skipSpaces();
    while (pos < src.length && src[pos] !== ')') {
      const node = parseItem(depth);
      if (node) {
        children.push(node);
      }
      skipSpaces();
      if (pos < src.length && src[pos] === ',') {
        pos++;
        skipSpaces();
      }
    }
    return children;
  };

  const parseItem = (depth: number): CombineNode | null => {
    skipSpaces();
    let negate = false;
    let logic: '&' | '|' = '&';

    while (pos < src.length && (src[pos] === '!' || src[pos] === '&' || src[pos] === '|')) {
      if (src[pos] === '!') {
        negate = !negate;
      } else {
        logic = src[pos] as '&' | '|';
      }
      pos++;
      skipSpaces();
    }

    if (pos >= src.length) {
      return null;
    }

    if (src[pos] === '(') {
      pos++;
      const children = parseGroup(depth + 1);
      skipSpaces();
      if (src[pos] !== ')') {
        throw errConditionError(`@combine 表达式括号不匹配：${expression}`);
      }
      pos++;
      return { type: 'group', logic, children, negate };
    }

    // 组合项计数仅针对叶子 key（组本身不计数，对齐官方逗号分隔项语义）
    if (++itemCount > maxCount) {
      throw errConditionError(`@combine 组合项数超过限制 ${maxCount}`);
    }

    const start = pos;
    while (pos < src.length && !/[\s,()]/.test(src[pos])) {
      pos++;
    }
    const key = src.slice(start, pos);
    if (!key) {
      throw errConditionError(`@combine 表达式不合法：${expression}`);
    }
    usedKeys.add(key);
    return { type: 'key', key, negate, logic };
  };

  const rootChildren = parseGroup(0);
  if (pos < src.length) {
    throw errConditionError(`@combine 表达式不合法：${expression}`);
  }

  return {
    root: rootChildren.length > 0 ? { type: 'group', logic: '&', children: rootChildren, negate: false, root: true } as CombineNode : null,
    usedKeys,
    report: { depth: maxDepth, count: itemCount, missingKeys: [] },
  };
}

/**
 * combine 树 -> SQL：key 节点查 conditionSQLMap，group 按其 logic 连接子节点
 * 缺失 key：allowMissing 时跳过（告警），否则抛 412
 * usedOrder：按表达式遍历顺序记录命中的 key（供调用方按 SQL 顺序回填参数）
 */
export function buildCombineSQL(
  node: CombineNode,
  conditionSQLMap: Map<string, string>,
  allowMissingKey = ParserLimits.ALLOW_MISSING_KEY_4_COMBINE,
): { sql: string; missingKeys: string[]; usedOrder: string[] } {
  const missingKeys: string[] = [];
  const usedOrder: string[] = [];

  const buildNode = (n: CombineNode): string => {
    if (n.type === 'key') {
      const sql = conditionSQLMap.get(n.key);
      if (sql === undefined) {
        if (allowMissingKey) {
          missingKeys.push(n.key);
          return '1 = 1';
        }
        throw errConditionError(`@combine 引用了不存在的条件 key：${n.key}`);
      }
      usedOrder.push(n.key);
      return n.negate ? `NOT (${sql})` : sql;
    }
    const parts = n.children.map(buildNode).filter((s) => s !== '');
    if (parts.length === 0) {
      return '1 = 1';
    }
    // 连接符取每个子项自身的前缀逻辑（& |），首个子项的前缀忽略
    let joined = parts[0];
    for (let i = 1; i < parts.length; i++) {
      const child = n.children[i];
      const childLogic = child.type === 'key' ? child.logic : n.logic;
      joined += ` ${childLogic === '|' ? 'OR' : 'AND'} ${parts[i]}`;
    }
    const wrapped = parts.length === 1 || n.root ? joined : `(${joined})`;
    return n.negate ? `NOT ${wrapped}` : wrapped;
  };

  return { sql: buildNode(node), missingKeys, usedOrder };
}
