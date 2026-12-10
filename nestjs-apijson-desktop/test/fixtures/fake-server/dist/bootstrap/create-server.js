const http = require('node:http')

function testConnectionWith(config) {
  if (!config || typeof config !== 'object') {
    return Promise.resolve({ ok: false, message: '配置不合法' })
  }
  if (config.type === 'sqlite') {
    return Promise.resolve({ ok: true, version: '3.50.4' })
  }
  if (config.type === 'mysql') {
    return Promise.resolve({ ok: false, message: '演示用：连接失败' })
  }
  return Promise.resolve({ ok: false, message: `不支持的数据库类型: ${config.type}` })
}

function createAdmin(baseUrl, port) {
  return {
    call: async (method, params) => {
      switch (method) {
        case 'server.info':
          return { baseUrl, port, dbType: 'sqlite', dbName: ':memory:', dbVersion: 'SQLite 3.50.4', startedAt: Date.now() }
        case 'server.shutdown':
          return { ok: true }
        case 'db.testConnection':
          return testConnectionWith(params)
        case 'access.list':
          return { rows: [], unconfiguredTables: [] }
        case 'access.save':
          return { ok: true, appliedAt: Date.now() }
        case 'access.resetDefaults':
          return { ok: true }
        case 'tables.list':
          return { tables: [] }
        case 'tables.schema':
          return { columns: [], indexes: [] }
        case 'data.page':
          return { rows: [], total: 0, page: 1, pageSize: 50 }
        case 'auth.issueToken':
          return { token: 'fake-token', expiresAt: Date.now() + 86400000 }
        case 'cache.stats':
          return { entries: 0, hits: 0, misses: 0 }
        case 'cache.flush':
          return { removed: 0 }
        case 'system.initSchema':
          return { created: [], seeded: [] }
        default:
          throw Object.assign(new Error(`未知管理方法: ${method}`), { code: 'UNKNOWN_METHOD' })
      }
    },
  }
}

function createServer(options = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      if (request.url.startsWith('/get')) {
        response.setHeader('Content-Type', 'application/json')
        response.end(JSON.stringify({ code: 200, msg: 'ok' }))
        return
      }
      response.statusCode = 200
      response.end('ok')
    })
    server.once('error', reject)
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', () => {
      const port = server.address().port
      const baseUrl = `http://${options.host || '127.0.0.1'}:${port}`
      const timer = setInterval(() => {
        if (typeof options.log === 'function') {
          options.log({ time: Date.now(), level: 'debug', scope: 'FakeServer', message: '演示日志', sql: 'SELECT 1', params: [] })
        }
      }, 1000)
      resolve({
        app: null,
        port,
        baseUrl,
        admin: createAdmin(baseUrl, port),
        close: () =>
          new Promise((done) => {
            clearInterval(timer)
            server.close(() => done())
          }),
      })
    })
  })
}

module.exports = { createServer, testConnectionWith }
