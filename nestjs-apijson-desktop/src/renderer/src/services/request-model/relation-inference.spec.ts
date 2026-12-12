import { describe, expect, it } from 'vitest'
import type { TableSchema } from '@shared/admin-protocol'
import {
  findForeignColumnTo,
  findTableName,
  inferForeignKey,
  inferForeignKeyTarget,
  listChildTableCandidates,
  normalizeIdentifier,
  primaryKeyColumn,
} from '@renderer/services/request-model/relation-inference'

interface ColumnSeed {
  name: string
  type?: string
  primaryKey?: boolean
}

const schema = (columns: ColumnSeed[]): TableSchema => ({
  columns: columns.map((column) => ({
    name: column.name,
    type: column.type ?? 'TEXT',
    primaryKey: column.primaryKey ?? false,
    autoIncrement: false,
    nullable: true,
  })),
  indexes: [],
})

const schemaOf = (lookup: Record<string, TableSchema>) => (table: string) => lookup[table]

describe('relation inference', () => {
  it('标识符比较忽略大小写与下划线', () => {
    expect(normalizeIdentifier('app_item')).toBe('appitem')
    expect(normalizeIdentifier('UserId')).toBe('userid')
    expect(findTableName(['User', 'app_item'], 'user')).toBe('User')
    expect(findTableName(['User', 'app_item'], 'APP_ITEM')).toBe('app_item')
    expect(findTableName(['User'], 'Moment')).toBeUndefined()
  })

  it('主键列取第一个主键，缺主键时回退到 id 列，两者皆无返回 null', () => {
    expect(primaryKeyColumn(schema([{ name: 'uid', primaryKey: true }, { name: 'name' }]))).toBe('uid')
    expect(primaryKeyColumn(schema([{ name: 'name' }, { name: 'id' }]))).toBe('id')
    expect(primaryKeyColumn(schema([{ name: 'name' }]))).toBeNull()
    expect(primaryKeyColumn(undefined)).toBeNull()
  })

  it('外键列：去掉 Id 后缀匹配表名，指向该表主键', () => {
    const tables = ['User', 'Moment', 'app_item']
    const lookup: Record<string, TableSchema> = {
      User: schema([{ name: 'id', primaryKey: true }, { name: 'name' }]),
      Moment: schema([{ name: 'uid', primaryKey: true }]),
      app_item: schema([{ name: 'id', primaryKey: true }]),
    }
    expect(inferForeignKey('userId', tables, schemaOf(lookup))).toEqual({
      column: 'userId',
      targetTable: 'User',
      targetField: 'id',
    })
    expect(inferForeignKey('momentId', tables, schemaOf(lookup))).toEqual({
      column: 'momentId',
      targetTable: 'Moment',
      targetField: 'uid',
    })
    expect(inferForeignKey('app_itemId', tables, schemaOf(lookup))).toEqual({
      column: 'app_itemId',
      targetTable: 'app_item',
      targetField: 'id',
    })
  })

  it('外键目标表解析不依赖表结构，结构未知时也能先给出候选表', () => {
    const tables = ['User', 'Moment']
    expect(inferForeignKeyTarget('userId', tables)).toBe('User')
    expect(inferForeignKeyTarget('id', tables)).toBeNull()
    expect(inferForeignKeyTarget('valid', tables)).toBeNull()
    expect(inferForeignKeyTarget('momentId', tables)).toBe('Moment')
    expect(inferForeignKeyTarget('name', tables)).toBeNull()
    expect(inferForeignKey('userId', tables, () => undefined)).toBeNull()
  })

  it('不构成外键的情形返回 null', () => {
    const tables = ['User']
    const lookup: Record<string, TableSchema> = {
      User: schema([{ name: 'id', primaryKey: true }]),
    }
    expect(inferForeignKey('id', tables, schemaOf(lookup))).toBeNull()
    expect(inferForeignKey('valid', tables, schemaOf(lookup))).toBeNull()
    expect(inferForeignKey('Id', tables, schemaOf(lookup))).toBeNull()
    expect(inferForeignKey('momentId', tables, schemaOf(lookup))).toBeNull()
    expect(inferForeignKey('userTag', tables, schemaOf(lookup))).toBeNull()
    const noPk = ['Thing']
    const thingLookup: Record<string, TableSchema> = { Thing: schema([{ name: 'name' }]) }
    expect(inferForeignKey('thingId', noPk, schemaOf(thingLookup))).toBeNull()
    expect(inferForeignKey('userId', ['User'], () => undefined)).toBeNull()
  })

  it('子表候选：其它表中含“表名+id”列的表，排除自身与未加载结构', () => {
    const tables = ['User', 'Comment', 'Login', 'Privacy', 'Verify']
    const lookup: Record<string, TableSchema> = {
      Comment: schema([{ name: 'id' }, { name: 'userId' }, { name: 'momentId' }]),
      Login: schema([{ name: 'USER_ID' }]),
      Privacy: schema([{ name: 'userId' }]),
      User: schema([{ name: 'id' }, { name: 'userId' }]),
    }
    expect(listChildTableCandidates('User', tables, schemaOf(lookup))).toEqual([
      { table: 'Comment', column: 'userId' },
      { table: 'Login', column: 'USER_ID' },
      { table: 'Privacy', column: 'userId' },
    ])
    expect(listChildTableCandidates('Verify', tables, schemaOf(lookup))).toEqual([])
    expect(listChildTableCandidates('User', tables, schemaOf({}))).toEqual([])
  })

  it('连接预填：副表指向当前表的外键列与当前表主键', () => {
    const lookup: Record<string, TableSchema> = {
      Login: schema([{ name: 'id', primaryKey: true }, { name: 'userId' }]),
      User: schema([{ name: 'id', primaryKey: true }]),
      Comment: schema([{ name: 'id' }, { name: 'content' }]),
    }
    expect(findForeignColumnTo('Login', 'User', schemaOf(lookup))).toEqual({ column: 'userId', field: 'id' })
    expect(findForeignColumnTo('Comment', 'User', schemaOf(lookup))).toBeNull()
    expect(findForeignColumnTo('User', 'User', schemaOf(lookup))).toBeNull()
    expect(findForeignColumnTo('Login', 'User', schemaOf({}))).toBeNull()
  })
})
