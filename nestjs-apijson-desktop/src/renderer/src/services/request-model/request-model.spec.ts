import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import {
  buildConditionKey,
  inferValueKind,
  parseControlText,
  parseRequest,
  recognizeOperator,
  serializeRequest,
} from '@renderer/services/request-model'
import type { ConsoleEndpointName, ParsedRequest, RequestModel } from '@renderer/services/request-model'
import { CONSOLE_EXAMPLES } from '@renderer/stores/console-store'

interface RequestSample {
  name: string
  endpoint: ConsoleEndpointName
  identity: string
  expect?: string
  body: unknown
}

const samplesPath = resolve(process.cwd(), 'test/fixtures/request-samples.json')
const samples = JSON.parse(readFileSync(samplesPath, 'utf8')) as RequestSample[]

/** 行标识由计数器生成，往返对比时置空 */
function stripIds(model: RequestModel): RequestModel {
  const clone = JSON.parse(JSON.stringify(model)) as RequestModel
  const walkNode = (node: RequestModel['root']): void => {
    if (!node) return
    for (const condition of node.conditions) condition.id = ''
    for (const field of node.data) field.id = ''
    for (const relation of node.relations) {
      if (relation.kind === 'child') walkNode(relation.node)
    }
  }
  for (const row of clone.rows) {
    row.id = ''
    for (const field of row.fields) field.id = ''
  }
  walkNode(clone.root)
  return clone
}

function roundTrip(text: string, endpoint: ConsoleEndpointName): { first: ParsedRequest; second: ParsedRequest } {
  const first = parseRequest(text, endpoint)
  expect(first.model).not.toBeNull()
  const serialized = serializeRequest(first.model as RequestModel, endpoint)
  const second = parseRequest(serialized, endpoint)
  expect(second.model).not.toBeNull()
  expect(stripIds(second.model as RequestModel)).toEqual(stripIds(first.model as RequestModel))
  expect(second.problems).toEqual(first.problems)
  return { first, second }
}

describe('operator catalog', () => {
  it('每个运算符拼出的键符合服务端后缀', () => {
    expect(buildConditionKey('id', 'eq')).toBe('id')
    expect(buildConditionKey('id', 'ne')).toBe('id!')
    expect(buildConditionKey('tag', 'isNull')).toBe('tag')
    expect(buildConditionKey('tag', 'notNull')).toBe('tag!')
    expect(buildConditionKey('id', 'gte')).toBe('id>=')
    expect(buildConditionKey('id', 'lte')).toBe('id<=')
    expect(buildConditionKey('id', 'gt')).toBe('id>')
    expect(buildConditionKey('id', 'lt')).toBe('id<')
    expect(buildConditionKey('name', 'like')).toBe('name$')
    expect(buildConditionKey('name', 'regexp')).toBe('name~')
    expect(buildConditionKey('id', 'between')).toBe('id%')
    expect(buildConditionKey('id', 'notBetween')).toBe('id!%')
    expect(buildConditionKey('id', 'in')).toBe('id{}')
    expect(buildConditionKey('id', 'notIn')).toBe('id!{}')
  })

  it('按服务端顺序从键识别运算符', () => {
    expect(recognizeOperator('name$')).toEqual({ operator: 'like', column: 'name' })
    expect(recognizeOperator('name~')).toEqual({ operator: 'regexp', column: 'name' })
    expect(recognizeOperator('id!%')).toEqual({ operator: 'notBetween', column: 'id' })
    expect(recognizeOperator('id%')).toEqual({ operator: 'between', column: 'id' })
    expect(recognizeOperator('id!{}')).toEqual({ operator: 'notIn', column: 'id' })
    expect(recognizeOperator('id{}')).toEqual({ operator: 'in', column: 'id' })
    expect(recognizeOperator('id>=')).toEqual({ operator: 'gte', column: 'id' })
    expect(recognizeOperator('id<=')).toEqual({ operator: 'lte', column: 'id' })
    expect(recognizeOperator('id>')).toEqual({ operator: 'gt', column: 'id' })
    expect(recognizeOperator('id<')).toEqual({ operator: 'lt', column: 'id' })
    expect(recognizeOperator('id!')).toEqual({ operator: 'ne', column: 'id' })
    expect(recognizeOperator('id')).toEqual({ operator: null, column: 'id' })
  })

  it('目录外后缀不被目录内后缀误识别', () => {
    expect(recognizeOperator('pictureList<>')).toEqual({ operator: null, column: 'pictureList<>' })
    expect(recognizeOperator('pictureList!<>')).toEqual({ operator: null, column: 'pictureList!<>' })
    expect(recognizeOperator('path}')).toEqual({ operator: null, column: 'path}' })
    expect(recognizeOperator('path!}{')).toEqual({ operator: null, column: 'path!}{' })
    expect(recognizeOperator('name*~')).toEqual({ operator: null, column: 'name*~' })
    expect(recognizeOperator('name[')).toEqual({ operator: null, column: 'name[' })
    expect(recognizeOperator('name{')).toEqual({ operator: null, column: 'name{' })
  })
})

describe('column types', () => {
  it('按列类型推断控件形态，布尔列不会被当成整数列', () => {
    expect(inferValueKind('TINYINT(1) BOOLEAN')).toBe('boolean')
    expect(inferValueKind('INT')).toBe('number')
    expect(inferValueKind('DECIMAL(10,2)')).toBe('number')
    expect(inferValueKind('DATETIME')).toBe('datetime')
    expect(inferValueKind('DATE')).toBe('date')
    expect(inferValueKind('TEXT')).toBe('text')
    expect(inferValueKind(undefined)).toBe('text')
  })

  it('控件文本与 JSON 值互转，非法输入不写回', () => {
    expect(parseControlText('number', ' 42 ')).toEqual({ ok: true, value: 42 })
    expect(parseControlText('number', 'abc')).toEqual({ ok: false })
    expect(parseControlText('number', '')).toEqual({ ok: false })
    expect(parseControlText('boolean', 'true')).toEqual({ ok: true, value: true })
    expect(parseControlText('boolean', 'yes')).toEqual({ ok: false })
    expect(parseControlText('datetime', '2026-12-12 08:00:00')).toEqual({ ok: true, value: '2026-12-12 08:00:00' })
    expect(parseControlText('datetime', '2026-12-12')).toEqual({ ok: false })
    expect(parseControlText('date', '2026-12-12')).toEqual({ ok: true, value: '2026-12-12' })
    expect(parseControlText('text', '任意')).toEqual({ ok: true, value: '任意' })
  })
})

describe('parseRequest 顶层识别', () => {
  it('单对象', () => {
    const { first } = roundTrip('{"User":{"id":1}}', 'get')
    expect(first.model?.shape).toBe('object')
    expect(first.model?.root?.table).toBe('User')
    expect(first.problems).toEqual([])
  })

  it('数组包装', () => {
    const { first } = roundTrip('{"[]":{"count":5,"User":{"id>":1}}}', 'gets')
    expect(first.model?.shape).toBe('array')
    expect(first.model?.root?.shape).toBe('array')
    expect(first.model?.root?.paging).toEqual({ count: 5 })
    expect(first.model?.root?.conditions).toHaveLength(1)
  })

  it('数组简写与包装等价', () => {
    const { first } = roundTrip('{"User[]":{"count":5,"User":{"id<=":3}}}', 'gets')
    expect(first.model?.shape).toBe('array')
    expect(first.model?.root?.table).toBe('User')
    expect(first.model?.root?.paging).toEqual({ count: 5 })
  })

  it('批量写入：对象数组与简写数组', () => {
    const { first } = roundTrip('{"Comment":[{"id":1},{"id":2}]}', 'post')
    expect(first.model?.shape).toBe('batch')
    expect(first.model?.root?.table).toBe('Comment')
    expect(first.model?.rows).toHaveLength(2)

    const shorthand = roundTrip('{"Comment[]":[{"id":1}]}', 'post')
    expect(shorthand.first.model?.shape).toBe('batch')
  })

  it('空对象与无表的请求按 none 处理', () => {
    const empty = parseRequest('{}', 'get')
    expect(empty.model?.shape).toBe('none')
    expect(empty.model?.root).toBeNull()
    expect(empty.problems).toEqual([])

    const globalsOnly = roundTrip('{"tag":"demo"}', 'get')
    expect(globalsOnly.first.model?.shape).toBe('none')
    expect(globalsOnly.first.model?.extras).toEqual({ tag: 'demo' })
  })

  it('JSON 语法错误与非对象返回 null 模型', () => {
    const broken = parseRequest('{"User":', 'get')
    expect(broken.model).toBeNull()
    expect(broken.problems[0]?.message).toContain('JSON 解析失败')

    const notObject = parseRequest('[1,2]', 'get')
    expect(notObject.model).toBeNull()
    expect(notObject.problems[0]?.message).toBe('请求体不是 JSON 对象')
  })
})

describe('parseRequest 表配置归类', () => {
  it('@column：纯列名进勾选，函数与别名进 extraColumns，* 记为全选', () => {
    const { first } = roundTrip('{"[]":{"User":{"@column":"id,name,COUNT(id):total,left(name,2):short"}}}', 'gets')
    const root = first.model?.root
    expect(root?.fields).toEqual({ mode: 'explicit', picks: [{ expression: 'id' }, { expression: 'name' }] })
    expect(root?.extraColumns).toEqual(['COUNT(id):total', 'left(name,2):short'])

    const all = roundTrip('{"User":{"@column":"*"}}', 'get')
    expect(all.first.model?.root?.fields).toEqual({ mode: 'all', picks: [] })

    const mixed = roundTrip('{"User":{"@column":"*,id"}}', 'get')
    expect(mixed.first.model?.root?.extras['@column']).toBe('*,id')
  })

  it('@order：纯列名加 +/- 进排序项，含表达式时整串进 extras', () => {
    const { first } = roundTrip('{"[]":{"User":{"@order":"sex-,id+"}}}', 'gets')
    expect(first.model?.root?.order).toEqual([
      { expression: 'sex', direction: 'desc' },
      { expression: 'id', direction: 'asc' },
    ])

    const mixed = roundTrip('{"User":{"@order":"id-,COUNT(id)"}}', 'get')
    expect(mixed.first.model?.root?.extras['@order']).toBe('id-,COUNT(id)')
  })

  it('@join：五种常用连接进关联列表，其它符号进 extraJoins', () => {
    const { first } = roundTrip(
      '{"User":{"@join":"</Login/id/userId@,&/Comment/id/toId@,*/Verify"}}',
      'get',
    )
    const root = first.model?.root
    expect(root?.relations.filter((relation) => relation.kind === 'join')).toEqual([
      { kind: 'join', type: 'LEFT', table: 'Login', mainField: 'id', field: 'userId' },
      { kind: 'join', type: 'INNER', table: 'Comment', mainField: 'id', field: 'toId' },
    ])
    expect(root?.extraJoins).toEqual(['*/Verify'])

    const threeSegment = roundTrip('{"User":{"@join":"@/Moment/userId@"}}', 'get')
    expect(threeSegment.first.model?.root?.relations).toEqual([
      { kind: 'join', type: 'APP', table: 'Moment', mainField: 'userId', field: 'userId' },
    ])
  })

  it('count/page：数组形态进分页，单对象形态原样保留', () => {
    const arrayShape = roundTrip('{"[]":{"count":5,"page":1,"User":{}}}', 'gets')
    expect(arrayShape.first.model?.root?.paging).toEqual({ count: 5, page: 1 })

    const objectShape = roundTrip('{"User":{"count":3}}', 'get')
    expect(objectShape.first.model?.root?.paging).toEqual({})
    expect(objectShape.first.model?.root?.extras.count).toBe(3)

    const invalid = roundTrip('{"[]":{"count":"x","User":{}}}', 'gets')
    expect(invalid.first.model?.root?.paging).toEqual({})
    expect(invalid.first.model?.root?.extras.count).toBe('x')
  })

  it('指令与保留键进入 extras', () => {
    const { first } = roundTrip(
      '{"User":{"@role":"OWNER","@group":"sex","query":2,"compat":true,"range":0,"total":1,"@having":"COUNT(sex) > 0"}}',
      'get',
    )
    expect(first.model?.root?.extras).toEqual({
      '@role': 'OWNER',
      '@group': 'sex',
      query: 2,
      compat: true,
      range: 0,
      total: 1,
      '@having': 'COUNT(sex) > 0',
    })
  })

  it('目录外的条件键原样保留', () => {
    const { first } = roundTrip('{"User":{"id":1,"contactIdList<>":38671,"pictureList}{":"$.0","name*~":"T"}}', 'get')
    const root = first.model?.root
    expect(root?.conditions).toHaveLength(1)
    expect(root?.extras['contactIdList<>']).toBe(38671)
    expect(root?.extras['pictureList}{']).toBe('$.0')
    expect(root?.extras['name*~']).toBe('T')
  })

  it('子查询条件进入 extras', () => {
    const { first } = roundTrip('{"User":{"id{}":{"from":"Comment"}}}', 'get')
    expect(first.model?.root?.conditions).toHaveLength(0)
    expect(Object.keys(first.model?.root?.extras ?? {})).toContain('id{}')

    const plainWithFrom = roundTrip('{"User":{"id":{"from":"Comment"}}}', 'get')
    expect(plainWithFrom.first.model?.root?.conditions).toHaveLength(0)
    expect(plainWithFrom.first.model?.root?.extras.id).toEqual({ from: 'Comment' })
  })

  it('数组包装内多张表：第一张为主表，其余进 extraTables 并提示', () => {
    const { first } = roundTrip('{"[]":{"User":{"id":1},"Moment":{"id":2}}}', 'gets')
    expect(first.model?.root?.table).toBe('User')
    expect(first.model?.extraTables).toEqual({ Moment: { id: 2 } })
    expect(first.problems[0]?.message).toContain('还有 1 张表')
  })

  it('数组包装内没有表对象时按无法识别处理', () => {
    const { first } = roundTrip('{"[]":{"count":5}}', 'gets')
    expect(first.model?.shape).toBe('none')
    expect(first.model?.extras['[]']).toEqual({ count: 5 })
    expect(first.problems[0]?.message).toContain('没有表对象')
  })
})

describe('parseRequest 普通键按端点解释', () => {
  it('读取与删除端点是等值条件，null 是为空', () => {
    const read = roundTrip('{"User":{"id":1,"tag":null,"tag!":null,"id!":2}}', 'get')
    const operators = read.first.model?.root?.conditions.map((condition) => condition.operator)
    expect(operators).toEqual(['eq', 'isNull', 'notNull', 'ne'])

    const remove = roundTrip('{"Comment":{"momentId":1}}', 'delete')
    expect(remove.first.model?.root?.conditions).toEqual([
      { id: expect.any(String), column: 'momentId', operator: 'eq', value: 1 },
    ])
  })

  it('post 端点全部是数据字段，条件键原样保留', () => {
    const { first } = roundTrip('{"Moment":{"userId":1,"content":"x","id>":3}}', 'post')
    const root = first.model?.root
    expect(root?.data.map((field) => field.column)).toEqual(['userId', 'content'])
    expect(root?.conditions).toHaveLength(0)
    expect(root?.extras['id>']).toBe(3)
  })

  it('put 端点：只有 id 是定位条件，其余普通键是数据', () => {
    const { first } = roundTrip('{"Moment":{"id":1,"content":"更新后的内容"}}', 'put')
    const root = first.model?.root
    expect(root?.conditions).toEqual([{ id: expect.any(String), column: 'id', operator: 'eq', value: 1 }])
    expect(root?.data.map((field) => field.column)).toEqual(['content'])
  })

  it('put 端点：其它列的单元素属于读作属于，不改写成等于', () => {
    const { first } = roundTrip('{"Moment":{"id":1,"uuid{}":["abc"]}}', 'put')
    const condition = first.model?.root?.conditions.find((item) => item.column === 'uuid')
    expect(condition?.operator).toBe('in')
    expect(condition?.value).toEqual(['abc'])
  })

  it('端点切换后重新解析：get 的条件在 post 下变成数据', () => {
    const asRead = parseRequest('{"Moment":{"id":1}}', 'get')
    expect(asRead.model?.root?.conditions).toHaveLength(1)
    const asWrite = parseRequest('{"Moment":{"id":1}}', 'post')
    expect(asWrite.model?.root?.conditions).toHaveLength(0)
    expect(asWrite.model?.root?.data).toHaveLength(1)
  })
})

describe('parseRequest 子表与关联', () => {
  it('子表递归解析并提取引用赋值关联', () => {
    const { first } = roundTrip('{"User":{"id":1,"Moment":{"userId@":"/User/id","count":2}}}', 'get')
    const relation = first.model?.root?.relations[0]
    expect(relation?.kind).toBe('child')
    if (relation?.kind === 'child') {
      expect(relation.table).toBe('Moment')
      expect(relation.link).toEqual({ column: 'userId', field: 'id' })
      expect(relation.node.paging).toEqual({ count: 2 })
    }
  })

  it('嵌套子表逐层提取关联', () => {
    const { first } = roundTrip(
      '{"User":{"id":1,"Moment":{"userId@":"/User/id","Comment":{"momentId@":"/Moment/id"}}}}',
      'get',
    )
    const momentRelation = first.model?.root?.relations[0]
    if (momentRelation?.kind !== 'child') {
      throw new Error('Moment 应是子表')
    }
    const commentRelation = momentRelation.node.relations[0]
    if (commentRelation.kind !== 'child') {
      throw new Error('Comment 应是子表')
    }
    expect(commentRelation.link).toEqual({ column: 'momentId', field: 'id' })
  })

  it('引用赋值路径不匹配祖先表时进入子表 extras', () => {
    const { first } = roundTrip('{"User":{"id":1,"Comment":{"userId@":"/[]/User/id"}}}', 'get')
    const relation = first.model?.root?.relations[0]
    if (relation?.kind === 'child') {
      expect(relation.link).toBeUndefined()
      expect(relation.node.extras['userId@']).toBe('/[]/User/id')
    } else {
      throw new Error('Comment 应是子表')
    }
  })

  it('根表内的引用赋值进入 extras', () => {
    const { first } = roundTrip('{"User":{"date@":"/User/date"}}', 'get')
    expect(first.model?.root?.extras['date@']).toBe('/User/date')
    expect(first.model?.root?.conditions).toHaveLength(0)
  })
})

describe('serializeRequest 标准写法', () => {
  it('键顺序固定：@join、@column、@order、条件、子表、extras', () => {
    const text = serializeRequest(
      {
        shape: 'object',
        root: {
          table: 'User',
          shape: 'object',
          fields: { mode: 'explicit', picks: [{ expression: 'id' }, { expression: 'name' }] },
          conditions: [{ id: 'c1', column: 'id', operator: 'gt', value: 1 }],
          data: [],
          order: [{ expression: 'id', direction: 'desc' }],
          paging: {},
          relations: [
            { kind: 'join', type: 'LEFT', table: 'Login', mainField: 'id', field: 'userId' },
            {
              kind: 'child',
              table: 'Comment',
              link: { column: 'userId', field: 'id' },
              node: {
                table: 'Comment',
                shape: 'array',
                fields: { mode: 'all', picks: [] },
                conditions: [],
                data: [],
                order: [],
                paging: { count: 2 },
                relations: [],
                extras: {},
                extraJoins: [],
                extraColumns: [],
              },
            },
          ],
          extras: { '@group': 'sex' },
          extraJoins: [],
          extraColumns: [],
        },
        rows: [],
        extras: {},
        extraTables: {},
      },
      'get',
    )
    const parsed = JSON.parse(text) as Record<string, Record<string, unknown>>
    expect(Object.keys(parsed.User)).toEqual([
      '@join',
      '@column',
      '@order',
      'id>',
      'Comment',
      '@group',
    ])
    expect(parsed.User.Comment).toEqual({ 'userId@': '/User/id', count: 2 })
    expect(text.split('\n')[1]?.startsWith('  "User"')).toBe(true)
  })

  it('全选时不生成 @column，未填的分页不生成', () => {
    const text = serializeRequest(
      {
        shape: 'array',
        root: {
          table: 'User',
          shape: 'array',
          fields: { mode: 'all', picks: [] },
          conditions: [],
          data: [],
          order: [],
          paging: {},
          relations: [],
          extras: {},
          extraJoins: [],
          extraColumns: [],
        },
        rows: [],
        extras: {},
        extraTables: {},
      },
      'gets',
    )
    expect(JSON.parse(text)).toEqual({ '[]': { User: {} } })
  })

  it('为空与不为空写成 null 值，属于写成数组', () => {
    const text = serializeRequest(
      {
        shape: 'object',
        root: {
          table: 'User',
          shape: 'object',
          fields: { mode: 'all', picks: [] },
          conditions: [
            { id: 'c1', column: 'tag', operator: 'isNull', value: null },
            { id: 'c2', column: 'tag', operator: 'notNull', value: null },
            { id: 'c3', column: 'id', operator: 'in', value: [1, 2] },
            { id: 'c4', column: 'id', operator: 'between', value: [1, 3] },
          ],
          data: [],
          order: [],
          paging: {},
          relations: [],
          extras: {},
          extraJoins: [],
          extraColumns: [],
        },
        rows: [],
        extras: {},
        extraTables: {},
      },
      'get',
    )
    expect(JSON.parse(text)).toEqual({
      User: { tag: null, 'tag!': null, 'id{}': [1, 2], 'id%': [1, 3] },
    })
  })

  it('更新请求里非 id 列的等于写成单元素的属于', () => {
    const text = serializeRequest(
      {
        shape: 'object',
        root: {
          table: 'Moment',
          shape: 'object',
          fields: { mode: 'all', picks: [] },
          conditions: [
            { id: 'c1', column: 'id', operator: 'eq', value: 1 },
            { id: 'c2', column: 'uuid', operator: 'eq', value: 'abc' },
          ],
          data: [{ id: 'd1', column: 'content', value: 'x' }],
          order: [],
          paging: {},
          relations: [],
          extras: {},
          extraJoins: [],
          extraColumns: [],
        },
        rows: [],
        extras: {},
        extraTables: {},
      },
      'put',
    )
    expect(JSON.parse(text)).toEqual({ Moment: { id: 1, 'uuid{}': ['abc'], content: 'x' } })
  })

  it('批量写入的每一项来自 rows', () => {
    const text = serializeRequest(
      {
        shape: 'batch',
        root: {
          table: 'Comment',
          shape: 'array',
          fields: { mode: 'all', picks: [] },
          conditions: [],
          data: [],
          order: [],
          paging: {},
          relations: [],
          extras: {},
          extraJoins: [],
          extraColumns: [],
        },
        rows: [
          { id: 'r1', fields: [{ id: 'f1', column: 'id', value: 1 }] },
          { id: 'r2', fields: [{ id: 'f2', column: 'id', value: 2 }] },
        ],
        extras: { tag: 'demo' },
        extraTables: {},
      },
      'post',
    )
    expect(JSON.parse(text)).toEqual({ Comment: [{ id: 1 }, { id: 2 }], tag: 'demo' })
  })

  it('无法识别的请求只保留 extras 与 extraTables', () => {
    const text = serializeRequest(
      { shape: 'none', root: null, rows: [], extras: { tag: 'demo' }, extraTables: { User: { id: 1 } } },
      'get',
    )
    expect(JSON.parse(text)).toEqual({ User: { id: 1 }, tag: 'demo' })
  })
})

describe('往返恒等', () => {
  it('九个内置示例往返不丢信息', () => {
    for (const example of CONSOLE_EXAMPLES) {
      roundTrip(example.bodyText, example.endpoint)
    }
  })

  it(`测试语料 ${samples.length} 条（不少于 30 条）往返不丢信息`, () => {
    expect(samples.length).toBeGreaterThanOrEqual(30)
    for (const sample of samples) {
      roundTrip(JSON.stringify(sample.body), sample.endpoint)
    }
  })
})
