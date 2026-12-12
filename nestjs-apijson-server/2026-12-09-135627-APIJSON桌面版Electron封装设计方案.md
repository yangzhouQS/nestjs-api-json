# APIJSON 桌面版（Electron 封装）设计方案

| 项 | 内容 |
|---|---|
| 版本 | v0.1，设计评审稿 |
| 日期 | 2026-12-09 |
| 状态 | 已实施。首版功能于 2026-12-10 完成并验证，实施中对本设计的修订见文末“实施记录” |
| 涉及工程 | `nestjs-apijson-server`（改造）、`nestjs-apijson-desktop`（新建） |
| 依据 | 《2026-10-26-151858-对齐官方APIJSON完整设计文档》、2026-12-09 代码审计、Electron 实测（第 2 章） |

阅读指引：做评审决策看第 1、4、8.1、14 章；开发看第 5 至 7 章；测试看第 13 章。

## 1. 背景与目标

### 1.1 现状问题

| # | 问题 | 具体表现 | 依据 |
|---|---|---|---|
| P1 | 启动门槛高 | 需要 Node 22.13 以上，并敲命令行启动 | SQLite 层依赖 `node:sqlite` |
| P2 | 配置靠手改文件 | 数据源、端口、前缀散落在环境变量里；示例配置默认带 `api` 前缀，实际路径是 `/api/get` 而不是官方的 `/get` | `configuration.ts:6-37`、`.env.example` |
| P3 | 调试要自己签令牌 | 没有 `/login`，JWT 只能在外部签发 | 现有设计文档 §17.2 |
| P4 | 权限改了留不住 | SQLite 模式每次启动都清空并重灌 `access`、`request` 表 | `sqlite-seeder.ts:7,321-349` |
| P5 | 看不到实际执行的 SQL | 只混在控制台 DEBUG 输出里，对应不到某一次请求 | `database.service.ts:60` |
| P6 | 有未修复的安全问题 | `/advanced/*` 无鉴权且有 SQL 注入；`@cast` 类型串未校验；权限矩阵 fail-open；JOIN 副表不校验 | 2026-12-09 审计 |

### 1.2 目标

- G1 免环境：双击即用，不需要安装 Node，不需要命令行。
- G2 必要操作界面化：第 8.1 节列出的 8 项操作全部在界面内完成。
- G3 配置可持久：权限矩阵修改后立即生效，重启后保留。
- G4 可观测：每次请求都能看到服务端实际执行的 SQL。
- G5 可分发：产出 Windows 安装包和便携版，在团队内共享。

### 1.3 非目标

首版不做以下内容：

- 连接远程 APIJSON 服务器，或当通用 HTTP 调试工具使用。列为二期候选。
- 请求结构规则编辑、SQL 控制台、请求集合、配置与数据的导入导出。列为二期候选。
- 代码签名、自动更新、macOS 与 Linux 安装包。列为二期候选。
- 账号体系、多用户、云端同步。不在本方案范围内。
- 补齐官方协议缺口（嵌套数组 `Table[]`、`[]` 多表数组等）。已在代码审计中单独记录，不随本方案实施。

二期候选清单见第 15.2 节。

### 1.4 成功标准

| 编号 | 标准 | 验收方式 |
|---|---|---|
| S1 | 双击图标到显示“运行中”不超过 3 秒（固态硬盘） | 冷启动 5 次，取最大值 |
| S2 | 权限页保存后 1 秒内新请求按新权限执行；重启应用后修改仍在 | 按第 9.2 节流程操作 |
| S3 | 调试台每次请求都能列出对应的 SQL | 发送 10 个不同请求逐一核对 |
| S4 | 游客请求 `Privacy` 得到 407，界面给出可读的说明 | 手工验证 |
| S5 | 切换数据源（含 MySQL 测试连接）、改权限、发请求、查数据全程不离开界面 | 手工验证 |
| S6 | 现有 311 个 vitest 用例保持通过 | 运行 `vitest run` |
| S7 | `/advanced/*` 返回 404；`@cast` 非法类型返回 406；未配置的表被拒绝 | 自动化用例 |

## 2. 可行性依据

2026-12-09 在本机用两个项目已安装的 Electron 做了实测。只覆盖 Windows，其他平台未测。

| 实测项 | 结果 |
|---|---|
| Electron 37.10.3，内置 Node 22.21.1 | `node:sqlite` 可用；现有 `dist/main.js` 零改动在 utilityProcess 中启动并提供服务 |
| 启动耗时 | 服务启动 0.6 至 0.9 秒，约 1 秒可访问，连续 8 次稳定 |
| Electron 33.4.11，内置 Node 20.18.3 | 没有 `node:sqlite`，报 `ERR_UNKNOWN_BUILTIN_MODULE` |
| 原生插件 | 抽查 mysql2、express 等 6 个运行时依赖，均无原生插件文件；SQLite 层只依赖 `node:fs`、`node:path`、`node:sqlite` |
| 配置注入 | 启动前注入环境变量即可切换数据源与端口，无需改代码 |
| 进程间通信 | utilityProcess 内 `require('electron').parentPort` 是 `undefined`，必须用 `process.parentPort` |
| 自行引导的副作用 | 绕过 `main.ts` 直接用 `NestFactory` 启动会丢失全局过滤器，游客请求 `/gets` 返回 500 而不是 407 |

由此确定三条约束：

- Electron 版本锁定 37 及以上。安装包不需要再带一个 Node，也不需要 electron-rebuild。
- 桌面端必须复用 `main.ts` 的启动流水线，不能自己另写一套（见 6.1）。
- 早期 4 次运行出现过 3 至 30 秒的启动停滞，之后 8 次未复现。推测与监听全部网卡触发 Windows 防火墙首次提示有关，未验证。桌面端只绑定回环地址，可规避（见 6.1、11.2）。

## 3. 用户与场景

### 3.1 用户

| 用户 | 关注点 | 主要使用的界面 |
|---|---|---|
| 前端、后端开发者 | 快速起一个本地 APIJSON 服务并调接口 | 调试台、服务页 |
| 测试与联调人员 | 用不同角色验证权限，定位报错 | 调试台、权限页 |
| 模块作者 | 调整某张表的权限或假删配置并验证 | 权限页、数据页 |

### 3.2 关键场景

| 编号 | 场景 | 操作与结果 |
|---|---|---|
| U1 | 第一次使用 | 打开应用，内置演示库自动就绪；在调试台选一个示例请求发送，立即看到结果 |
| U2 | 验证权限 | 以游客身份请求 `Privacy` 得到 407；切到 OWNER 身份重发，成功 |
| U3 | 调整权限 | 把 `Moment` 的 GETS 放开给游客并保存；用游客身份重发成功；第二天打开应用，配置仍在 |
| U4 | 排查问题 | 发送请求后看到报错；展开“本次请求执行的 SQL”，定位到出错的语句 |
| U5 | 接自己的库 | 在设置页切到 MySQL，测试连接通过后保存；服务重启；数据页出现自己的表；在权限页为新表添加配置 |

## 4. 方案比较与选择

| 维度 | A：utilityProcess 内嵌服务 | B：独立 Node 子进程 | C：启动器加浏览器页面 |
|---|---|---|---|
| 运行时 | Electron 自带 Node | 安装包内附带 Node，约 80MB | 用户自备 Node |
| 安装包体积 | 约 80 至 100MB | 约 150MB 以上 | 无 |
| 崩溃隔离 | 有 | 有 | 没有桌面壳 |
| 可分发性 | 单个安装包 | 单个安装包 | 要求用户会装 Node |
| 实现成本 | 中 | 中偏高 | 低，约 1 至 2 天 |

体积为经验值，未实测。

选择 A。理由是 Electron 自带的 Node 就能运行服务，不需要原生插件，实测零改动可启动，同时保留了崩溃隔离。

B 作为回退方案。触发条件只有一个：打包验证阶段发现 Electron 内置的 Node 无法运行服务产物。

C 不满足“免环境”的目标（G1），不采用。

## 5. 总体架构

### 5.1 进程模型

```
┌──────────────────────────── Electron ────────────────────────────────────
│  主进程（Node 22）                                                         │
│  ├─ 应用生命周期：单实例锁、窗口、退出清理                                 │
│  ├─ ServerSupervisor：启动、停止、重启、崩溃恢复                           │
│  ├─ SettingsStore：settings.json 与加密后的密钥                            │
│  └─ LogBuffer：缓存日志事件并推送给渲染进程                                │
│         │ contextBridge IPC（白名单 API）        │ MessageChannelMain（RPC）
│         ▼                                         ▼                        │
│  渲染进程（Chromium，沙箱）                 内嵌服务 utilityProcess（Node 22）
│  Vue 3 + Element Plus                      ├─ server-entry：接收配置，调用
│  五个页面                                   │   createServer，挂载管理通道
│    │                                       ├─ NestJS AppModule
│    │  fetch  http://127.0.0.1:<端口> ───────▶│   └─ LocalAdminModule      │
│    └───────────────────────────────────────▶└─ DatabaseService          │
│                                              （SQLite 或 MySQL）          │
└───────────────────────────────────────────────────────────────────────────
```

不在主进程里直接跑服务，原因有三点：

- 崩溃隔离：一次请求处理出错不会带走窗口。
- 可独立重启：改数据源只需要重启服务进程，约 1 秒，应用本身不用重启。
- 主进程保持响应：服务启动阶段的同步工作不会卡住界面。

### 5.2 模块划分

| 单元 | 职责 | 对外接口 | 依赖 |
|---|---|---|---|
| 主进程 `main` | 应用生命周期、单实例锁、窗口、退出清理 | 无 | Electron app、ServerSupervisor、SettingsStore |
| `ServerSupervisor` | 启停重启内嵌服务，预检连接，崩溃恢复 | `start`、`stop`、`restart`、`status` | utilityProcess、SettingsStore |
| `SettingsStore` | 读写 `settings.json`，加密保存密钥和密码 | `get`、`save`、`setSecret` | `electron.safeStorage` |
| `LogBuffer` | 缓存日志事件并推送给渲染进程 | `onEntry`、`clear`、`export` | 无 |
| 服务入口 `server-entry` | 接收启动配置，调用 `createServer`，挂载管理通道 | RPC | 服务端 `dist` |
| `LocalAdminModule` | 提供权限、数据、令牌等管理方法 | 12 个 RPC 方法（见 6.3） | MetadataService、DatabaseService、JwtService、CacheService |
| 渲染进程 | 五个页面 | `window.apijson` | IPC、HTTP |

### 5.3 目录结构

两个工程并排放在仓库根目录，服务端保持可独立运行：

```
nestjs-apijson-server/              现有服务
  src/bootstrap/create-server.ts    新增：可导入的启动函数
  src/main.ts                       改为调用 create-server 的薄入口
  src/modules/local-admin/          新增：本地管理通道
  src/modules/database/connection-checker.ts
                                    新增：按传入参数测试连接
nestjs-apijson-desktop/             新增：桌面工程
  electron-builder.yml
  scripts/pack-server.mjs           构建服务运行时目录
  shared/                           三方共享的类型与 RPC 契约
  src/main/                         主进程
    index.ts  server-supervisor.ts  settings-store.ts  log-buffer.ts  ipc.ts
  src/server-entry/index.ts         utilityProcess 入口
  src/preload/index.ts
  src/renderer/                     Vue 3 调试台
```

文件命名遵循公司规范：文件名中划线，变量小驼峰，组件名大驼峰。

### 5.4 技术选型

| 用途 | 选择 | 说明 |
|---|---|---|
| 运行时 | Electron 37 及以上 | 内置 Node 22.13 以上，自带 `node:sqlite` |
| 构建 | electron-vite | 主进程、预加载、渲染进程一套配置 |
| 打包 | electron-builder | NSIS 安装包与便携版 |
| 界面 | Vue 3、TypeScript、Element Plus、Pinia | 公司前端规范 |
| JSON 编辑器 | CodeMirror 6 | 体积小于 Monaco，支持 JSON 校验 |
| 测试 | Vitest、Playwright | Vitest 与服务端现有测试一致 |

### 5.5 启动时序

```
用户打开应用
 → 主进程：获取单实例锁；读取 settings.json，不存在则写入默认值；创建窗口，显示“正在启动服务”
 → ServerSupervisor：创建 utilityProcess，建立 RPC 通道
 → ServerSupervisor：调用 db.testConnection 做预检（见 7.2）
 → 预检通过：组装环境变量，下发 start
 → server-entry：设置 process.env，加载服务端 dist，调用 createServer
 → Nest 初始化：建库或连接，加载 access 与 request 表，监听 127.0.0.1:<端口>
 → server-entry：回传 ready，附带端口和数据库信息
 → 主进程：状态改为 running，通知渲染进程
 → 渲染进程：顶部显示“运行中”与 Base URL，各页面解除禁用
```

### 5.6 停止与异常

- 正常退出：主进程调用 `server.shutdown`，等待最多 3 秒，超时则强制结束子进程。
- 服务崩溃：子进程意外退出时状态改为 `crashed`，自动重启最多 3 次，间隔 1、2、4 秒；仍失败则停留在 `crashed` 并提供“重启”按钮。
- 预检失败：状态改为 `error`，显示原因（如“无法连接 MySQL”），不启动服务，并提供“打开设置”按钮。

## 6. 服务端改造设计

本章全部改动落在 `nestjs-apijson-server`，命令行用法保持不变。

### 6.1 启动函数

把 `main.ts:15-57` 的启动流水线原样搬进 `createServer`，只做参数化。全局管道、全局过滤器、全局前缀、Swagger 的注册顺序不变。

```ts
// src/bootstrap/create-server.ts
export interface CreateServerOptions {
  host?: string;                  // 默认不指定，监听全部网卡，与现状一致
  port?: number;                  // 默认取 PORT 或 3000；传 0 由系统分配空闲端口
  globalPrefix?: string;          // 默认取 GLOBAL_PREFIX；空字符串表示无前缀
  corsOrigins?: string[] | false; // 默认保持现状；false 表示关闭 CORS
  allowedHosts?: string[] | false;// 默认不校验；传入后 Host 头不在列表内返回 403
  swagger?: boolean;              // 默认 true
  log?: (entry: ServerLogEntry) => void;
}

export interface ServerLogEntry {
  time: number;
  level: 'log' | 'warn' | 'error' | 'debug';
  scope: string;         // 来源类名，如 DatabaseService
  message: string;
  requestId?: string;    // 属于某次 API 请求时存在
  sql?: string;          // 数据库日志附带
  params?: unknown[];
}

export interface StartedServer {
  app: INestApplication;
  port: number;
  baseUrl: string;
  close(): Promise<void>;
}
```

约定：

- 桌面端固定传 `host: '127.0.0.1'`、`port: 0`、`globalPrefix: ''`、`corsOrigins` 为渲染进程来源、`allowedHosts` 为 `127.0.0.1:<端口>` 与 `localhost:<端口>`。
- 端口传 0 时，`allowedHosts` 在实际端口分配完成后再生成，然后才挂载 Host 校验中间件。
- `close()` 调用 `app.close()`，触发各服务的 `onModuleDestroy`，关闭数据库连接并清理定时器。`CacheService` 的清理定时器目前没有在销毁时清除，需要补上。
- `main.ts` 改为调用 `createServer()` 并打印原有的两行启动日志。

### 6.2 配置来源

桌面端每次启动服务都是一个新的 utilityProcess，所以只需在 fork 时传入环境变量，服务端的配置加载逻辑不用改。`main.ts` 里的 `PORT` 与 `GLOBAL_PREFIX` 两个读取点改由 `createServer` 的参数承接。

| 设置项 | 环境变量 | 桌面端取值 |
|---|---|---|
| 数据库类型 | `DB_TYPE` | `sqlite` 或 `mysql` |
| SQLite 文件 | `DB_STORAGE` | 绝对路径 |
| 种子策略 | `DB_SQLITE_SEED` | `auto`（见 6.4） |
| MySQL 连接 | `DB_HOST`、`DB_PORT`、`DB_USERNAME`、`DB_PASSWORD`、`DB_DATABASE` | 来自设置页 |
| 忽略 `.env` 文件 | `IGNORE_ENV_FILE` | 恒为 `true` |
| 访问密钥 | `JWT_SECRET` | 首次运行生成的随机值 |
| 缓存类型 | `CACHE_TYPE` | 恒为 `memory` |

`IGNORE_ENV_FILE` 是新增项，需要在 `AppModule` 里对应设置 `ignoreEnvFile`。目的是不读到工作目录里碰巧存在的 `.env`。

### 6.3 本地管理通道

现有服务没有任何管理类接口，v1 的 `/permission/*` 等接口已在重构时删除。桌面版需要的权限读取、权限保存、签发测试令牌等能力，通过一条只在本机进程间存在的通道提供。

- 注册方式：环境变量 `LOCAL_ADMIN=1` 时，`AppModule` 才导入 `LocalAdminModule`。命令行启动不注册，不暴露任何入口。
- 传输：`MessageChannelMain`。不走 HTTP，不占端口，不受权限矩阵约束。所以在界面里改坏权限后仍然可以恢复。
- 消息格式：请求 `{ id, method, params }`；响应 `{ id, ok, result }` 或 `{ id, ok: false, error }`；服务端事件 `{ event: 'log', entry }`。
- 参数校验：在服务入口的适配层里逐个方法手写校验。表名必须匹配 `^[A-Za-z_][A-Za-z0-9_]*$`，并且存在于当前数据库中。

| 方法 | 入参 | 出参 | 复用的现有实现 |
|---|---|---|---|
| `server.info` | 无 | Base URL、数据库类型、库名、版本、启动时间 | `StartedServer`、`getDatabaseVersion()` |
| `server.shutdown` | 无 | 是否成功 | `StartedServer.close()` |
| `db.testConnection` | SQLite 路径，或 MySQL 连接参数 | 是否成功、版本号、失败原因 | 新增 `testConnectionWith()`（见 6.7） |
| `access.list` | 无 | 权限行数组、未配置的表名数组 | `query('SELECT * FROM access')`、`getTables()` |
| `access.save` | 新增或修改的行、要删除的表名 | 是否成功、生效时间 | `executeTransaction()` 加 `MetadataService.reload()` |
| `access.resetDefaults` | 无 | 是否成功 | 种子器中的 `seedAccessAndRequest` |
| `tables.list` | 无 | 表名与行数 | `getTables()` |
| `tables.schema` | 表名 | 列与索引 | `getTableSchema()` |
| `data.page` | 表名、页码、每页条数 | 行数组、总行数 | 新增：表名校验加参数化分页查询 |
| `auth.issueToken` | 角色、用户 ID | 令牌、过期时间 | `JwtService.sign({ sub, role })` |
| `cache.stats` | 无 | 命中数、条目数 | `getStats()` |
| `cache.flush` | 无 | 清除条数 | `flush()` |

权限行统一使用下面的结构，7 个角色列与 `metadata.service.ts:25-33` 的列映射一致，SQLite 与 MySQL 的建表语句都包含这些列：

```ts
interface AccessRow {
  id?: number;
  name: string;
  alias?: string;
  get: string[]; head: string[]; gets: string[]; heads: string[];
  post: string[]; put: string[]; delete: string[];
  fakeDelete?: { deletedKey: string; deletedValue: number } | null;
}
```

### 6.4 种子策略

这是权限编辑能够持久化的前提。现状是每次启动都执行 `DELETE FROM access` 后重灌（`sqlite-seeder.ts:321-349`）。

改为三种模式，由 `DB_SQLITE_SEED` 控制：

| 取值 | 行为 | 使用方 |
|---|---|---|
| `auto` | 建表；业务演示数据仅在表为空时写入；`access` 与 `request` 仅在表为空时写入 | 桌面端 |
| `always` | 现状：每次清空并重灌 `access` 与 `request` | 命令行，保持默认 |
| `never` | 只建表，不写任何数据 | 需要空库的场景 |

兼容现有取值：`true` 等同于 `always`，`false` 仍然表示不建任何表。

“恢复默认权限配置”按钮调用 `access.resetDefaults`，把 `access` 与 `request` 两张表恢复为种子内容。

### 6.5 安全修复

桌面版会把服务带到每台开发机上，所以以下修复排在桌面工程开工之前。它们对桌面版还有一层意义：权限矩阵 fail-open 会让“配置测试”得到错误的结果。

| # | 问题 | 修法 | 验收 |
|---|---|---|---|
| F1 | `/advanced/*` 无鉴权且有 SQL 注入 | 从 `AppModule` 移除 `AdvancedModule`，删除对应控制器与测试；聚合、子查询的构建函数如仍需保留，降级为不经 HTTP 暴露的内部服务 | 8 个路由全部返回 404 |
| F2 | 权限矩阵 fail-open（`access-verifier.service.ts:34-40`、`metadata.service.ts:97-104`） | 改为 fail-closed：未在 `access` 表配置的表一律拒绝；角色列为 `[]`、NULL 或非法 JSON 时视为无角色允许 | S7 |
| F3 | `@cast` 类型串未校验（`operator-registry.ts:205`） | 类型白名单：`SIGNED`、`UNSIGNED`、`INTEGER`、`DECIMAL`、`CHAR`、`DATE`、`DATETIME`、`TIME`、`JSON`；按数据库方言映射，例如 `INTEGER` 在 MySQL 上转成 `SIGNED` | S7 |
| F4 | JOIN 副表不校验权限 | 解析 `@join` 时为每个副表生成子规格，执行前走 `verifyAccess` | 游客经 JOIN 读 `Privacy` 被拒绝 |
| F5 | `@column` 等表达式允许子查询（`column-parser.ts:37`） | 括号内出现 `SELECT` 或 `FROM` 即拒绝；括号深度不超过 2；函数名走白名单；`@raw` 仅 OWNER 与 ADMIN 可用 | 游客经 `@column` 读 `Privacy` 被拒绝 |

JWT 密钥默认值 `default-secret`（`configuration.ts:43`）这次不动。桌面端自己生成随机密钥（见 7.5），命令行场景保持现状。

### 6.6 请求关联

为了让调试台能列出“本次请求执行的 SQL”，需要给日志加上请求标识。

- `APIJSONService.handle`（`apijson.service.ts:48`）入口生成一个短随机 `requestId`，放进 `AsyncLocalStorage`。
- `DatabaseService` 写 SQL 日志时读取并附带 `requestId`。
- `createServer` 传入 `log` 回调时，用桥接日志器替换 Nest 默认日志，所有日志逐条回调，不再写标准输出。
- HTTP 响应头增加 `X-Apijson-Request-Id`。调试台按它筛选日志流。

### 6.7 其余改动

- 新增 `testConnectionWith(config)`：与现有 `testConnection()` 并列的独立函数，不依赖 Nest 容器。MySQL 用临时连接加 5 秒超时执行 `SELECT VERSION()`；SQLite 文件存在时打开做一次读校验，不存在时校验父目录存在且可写，这样首次启动才能创建演示库。现有的 `testConnection()` 只能测服务自己已初始化的连接，不能满足设置页“先测再存”的需要。
- 依赖清理：移除未被源码引用的依赖，尤其是带原生文件的 `sqlite3`。否则打包时会被迫处理原生插件。同类还有 `typeorm`、`@nestjs/typeorm`、`pg`、`ioredis`、`redis`、`winston`、`class-validator`、`class-transformer`、`lodash`、`uuid`、`@nestjs/throttler`、`express-rate-limit`。
- 回归约束：现有 311 个用例必须保持通过（S6）。`/advanced/*` 相关的用例改写为断言 404。

## 7. 桌面壳设计

### 7.1 主进程

- 单实例锁：第二次启动时激活已有窗口。
- 首次运行：生成随机访问密钥并加密保存，创建默认数据目录。
- 窗口关闭即退出应用，退出前执行 5.6 的停止流程。首版不做托盘。
- 所有对渲染进程暴露的能力都经过 `contextBridge` 白名单（见 7.3）。

### 7.2 服务监督器

| 状态 | 含义 | 可执行的操作 |
|---|---|---|
| `stopped` | 未运行 | 启动 |
| `starting` | 正在预检或启动 | 无 |
| `running` | 已就绪 | 停止、重启 |
| `stopping` | 正在关闭 | 无 |
| `crashed` | 意外退出且自动重启失败 | 重启 |
| `error` | 预检失败，未启动 | 打开设置、重试 |

状态对象：

```ts
interface ServerStatus {
  state: 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed' | 'error';
  baseUrl?: string;
  port?: number;
  dbSummary?: string;   // 如 “SQLite：data/apijson.db” 或 “MySQL：192.168.1.10:3306/demo”
  startedAt?: number;
  lastError?: string;
}
```

启动前预检的作用是避免“显示运行中但每个请求都报错”。MySQL 连接池是懒连接的，连不上时服务照样能启动，错误要到第一次查询才出现。

端口默认取 0，由系统分配。设置页可以改成固定端口；端口被占用时进入 `error` 状态并提示。

### 7.3 IPC 契约

预加载脚本只暴露下面这一个对象，渲染进程没有其他访问主进程的途径。

```ts
interface ApijsonDesktopApi {
  server: {
    getStatus(): Promise<ServerStatus>;
    start(): Promise<ServerStatus>;
    stop(): Promise<ServerStatus>;
    restart(): Promise<ServerStatus>;
    onStatus(cb: (s: ServerStatus) => void): () => void;
  };
  logs: {
    onEntry(cb: (e: ServerLogEntry) => void): () => void;
    clear(): void;
    export(): Promise<string | null>;   // 返回导出文件路径，用户取消时为 null
  };
  admin: {
    call<T>(method: AdminMethod, params?: unknown): Promise<T>;
  };
  settings: {
    get(): Promise<DesktopSettings>;
    save(patch: Partial<DesktopSettings>): Promise<DesktopSettings>;
  };
  secrets: {
    setPassword(key: string, value: string | null): Promise<void>;
  };
  app: {
    platform: string;
    version: string; 
    openExternal(url: string): Promise<void>;
    showItemInPath(path: string): Promise<void>;
  };
}
```

三条规则：

- 启动配置由主进程从设置里推导，渲染进程不传递数据库密码和访问密钥。
- `secrets` 只有写入接口，密码永不回传渲染进程。设置页只显示“已设置”或“未设置”。
- `admin.call` 的方法名必须在 6.3 的白名单内，主进程转发前校验。

### 7.4 渲染进程安全基线

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。
- 生产环境用自定义协议 `app://apijson-desktop` 加载页面，开发环境是 `http://localhost:5173`。这两个来源构成服务端 CORS 白名单。
- 内容安全策略为 `default-src 'self'`，内联脚本禁用。
- 外部链接一律用系统浏览器打开。
- 主进程处理 IPC 时校验发送方来源。

### 7.5 持久化与敏感信息

数据目录使用 Electron 的 `userData`，Windows 上位于 `%APPDATA%\apijson-desktop`：

```
settings.json     普通设置
secrets.json      经 safeStorage 加密后的访问密钥与 MySQL 密码
data/apijson.db   默认演示库
```

```ts
interface DesktopSettings {
  schemaVersion: 1;
  dataSource:
    | { type: 'sqlite'; storage: 'default' | string }   // default 指向上面的演示库
    | { type: 'mysql'; host: string; port: number; user: string; database: string; ssl: boolean };
  server: {
    port: 0 | number;              // 0 表示随机
    globalPrefix: string;          // 默认空字符串
    autoStart: boolean;            // 默认 true
    logLevel: 'debug' | 'log' | 'warn' | 'error';
  };
  appearance: { theme: 'system' | 'light' | 'dark' };
}
```

- `safeStorage` 在 Windows 上基于 DPAPI，密文只能由当前用户解密。
- 如果系统加密不可用，设置页不提供“记住密码”，每次启动服务前要求输入。
- 修改数据源、端口、前缀属于启动期配置，保存后需要重启服务才生效。

## 8. 界面设计

### 8.0 设计原则

- 服务未运行时，依赖服务的页面整体置灰，并在页首给出“启动服务”入口。
- 危险操作二次确认：恢复默认权限、清空缓存。
- 每个异步操作都有加载、成功、失败三种反馈。失败信息直接展示服务端返回的 `msg`。
- 表格里显示摘要，点击后展开编辑。
- 遵循公司 Vue 3 与 TypeScript 规范，组件库用 Element Plus。

### 8.1 必要操作清单

本次评审确定首版界面化 6 组操作，拆解为下表 8 项。

| # | 必要操作 | 现在怎么做 | 界面化之后 | 所在界面 |
|---|---|---|---|---|
| O1 | 启动、停止、重启服务 | 命令行启动进程 | 顶部状态灯与服务页按钮 | 顶部栏、服务页 |
| O2 | 查看日志与实际执行的 SQL | 翻控制台输出 | 底部日志面板，可按级别和关键字过滤，可导出 | 日志面板 |
| O3 | 获取接口地址、打开文档 | 查配置文件或日志 | 一键复制 Base URL，一键打开 Swagger | 顶部栏、服务页 |
| O4 | 发送请求调试 | 自己拼 JSON，用 curl 或 Postman | 选端点、编辑 JSON、发送、查看响应 | 调试台 |
| O5 | 切换访问身份 | 自己签发 JWT | 身份下拉框，可填用户 ID | 调试台 |
| O6 | 切换数据源 | 改 `.env`，再重启进程 | 选 SQLite 文件或填 MySQL 连接，可先测试 | 设置页 |
| O7 | 修改权限矩阵 | 直接改数据库，重启后被覆盖 | 表格编辑，保存即生效，重启后保留 | 权限页 |
| O8 | 查看表结构与数据 | 另开数据库客户端 | 表列表、结构、分页数据 | 数据页 |

信息架构是五个页面加一个常驻日志面板：

```
┌─ 顶部栏 ────────────────────────────────────────────────
│ ● 运行中   http://127.0.0.1:52341  [复制]
├──────────┬──────────────────────────────────────────────
│ 服务      │
│ 调试台    │              页面内容区
│ 权限      │
│ 数据      │
│ 设置      │
├──────────┴──────────────────────────────────────────────
│ 日志面板（可折叠）
└─────────────────────────────────────────────────────────
```

### 8.2 服务页

目的：回答“服务在不在、地址是什么、连的是哪个库”。

```
┌───────────────────────────────────────────────────────
│ ● 运行中    已运行 00:12:31
│ 接口地址  http://127.0.0.1:52341            [复制]
│ 数据源    SQLite：C:\Users\me\AppData\Roaming\apijson-desktop\data\apijson.db
│ 数据库    SQLite 3.50.4        前缀  无
│ [停止]  [重启]  [打开 Swagger]  [清空缓存]
├───────────────────────────────────────────────────────
│ 最近日志（与底部日志面板同源）
└───────────────────────────────────────────────────────
```

- 状态灯五种颜色对应 7.2 的六个状态，其中 `stopping` 与 `stopped` 共用灰色。
- 状态为 `error` 或 `crashed` 时，卡片位置改为展示错误原因和对应按钮（“打开设置”或“重启”）。
- “清空缓存”点击后弹出确认，确认后调用 `cache.flush`，提示清除了多少条。
- 数据来源：状态来自 `server.onStatus`，数据库版本来自 `server.info`。
- “打开 Swagger”用系统浏览器打开 `<Base URL>/docs`。

### 8.3 调试台

目的：不离开应用就能发出任意 APIJSON 请求，并看清结果与背后执行的 SQL。

```
┌ 端点  [GET /get ▾]  /gets  /head  /heads  /post  /put  /delete  /crud
│ 身份  [游客 ▾]   用户 ID [ 1 ]              [发送  Ctrl+Enter]
├───────────────────────────────┬───────────────────────────────────────
│ 请求体（JSON）                 │ HTTP 200   code 200   耗时 12 ms
│ {                              │ 响应体 / 原始 / 表格
│   "User": { "id": 1 }          │   User
│ }                              │     id 1   name "Tommy"   …
│                                │ 本次请求执行的 SQL（2 条）
│ [格式化]  [示例请求 ▾]          │   1  SELECT `User`.* FROM `User` WHERE …
│                                │   2  SELECT COUNT(*) …
├───────────────────────────────┴───────────────────────────────────────
│ 历史   12:01 /get 游客 200   12:00 /post ADMIN 200   11:58 /gets 游客 407
└───────────────────────────────────────────────────────────────────────
```

端点选择：

- 下拉框列出 8 个端点。选 `/get` 等查询端点时默认身份为游客；选写入端点时默认身份为 OWNER，避免新手一上来就收到 407。

身份选择：

- 四个选项：游客、LOGIN、OWNER、ADMIN，后三项可填用户 ID。
- 令牌通过 `auth.issueToken` 获取，按“身份加用户 ID”缓存，过期或切换服务后失效。
- 游客请求被拒绝时（407 或 403），响应区顶部给出一句说明和“切换为 OWNER 重发”的快捷按钮。

请求编辑：

- CodeMirror 6，JSON 语法高亮，实时标出语法错误，错误时禁用“发送”。
- “格式化”快捷键 `Shift+Alt+F`。
- “示例请求”下拉框内置 6 个与当前语法兼容的示例：单表查询、分页数组、带条件的数组、新增、更新、删除。示例内容取自现有测试用例，保证可用。

响应展示：

- 三个标签页。响应体是可折叠的树；原始是格式化的 JSON 文本；表格在结果为数组时可用。
- “本次请求执行的 SQL”从日志流里按响应头 `X-Apijson-Request-Id` 筛选。响应到达后继续收集 300 毫秒，避免漏掉后到的日志。
- 参数列默认折叠，鼠标悬停或点击“显示参数”后才展示，因为写入语句的参数可能包含密码。

历史：

- 最多保留 100 条，存在渲染进程的 `localStorage` 里，按天分组。
- 点击一条历史可回填端点、请求体与身份。发送失败也记录。

### 8.4 权限页

目的：用表格的方式编辑“哪张表、哪种操作、允许哪些角色”，保存后立即生效。

```
┌ 快速填充 [公开只读] [登录可读写] [仅管理员] [禁止所有人]
│                                           [恢复默认配置]  [保存 Ctrl+S]
├──────────────┬────────┬───────┬───────┬────────┬────────┬────────┬────────┐
│ 表            │ 别名   │ GET   │ HEAD  │ GETS   │ POST   │ PUT    │ DELETE │
├──────────────┼────────┼───────┼───────┼────────┼────────┼────────┼────────┤
│ User          │        │ 全部  │ 全部  │ 登录+  │ 登录+  │ 登录+  │ 登录+  │
│ Privacy       │        │ OA    │ OA    │ OA     │ OA     │ OA     │ OA     │
│ Moment        │        │ 全部  │ 全部  │ 全部 △ │ 登录+  │ 登录+  │ 登录+  │
│ Order（未配置）│        │   ─   │   ─   │   ─    │   ─    │   ─    │  [配置]│
└──────────────┴────────┴───────┴───────┴────────┴────────┴────────┴────────┘
图例：全部 = 6 个角色   登录+ = LOGIN 及以上   OA = OWNER、ADMIN   △ = 已修改未保存
```

数据与展示：

- 进入页面时调用 `access.list`，同时拿到已配置的行和数据库里存在但未配置的表。
- 未配置的表在首版按 F2 的 fail-closed 规则会被拒绝，所以单独列出并提供“配置”按钮。
- 单元格显示角色摘要，点击后弹出包含 6 个角色复选框的面板，附带“全选”与“清空”。
- 角色面板提供全部 6 个角色以保证数据完整。其中 CONTACT 与 CIRCLE 的行级语义服务端尚未实现，面板里给出提示。
- 假删配置在行尾的展开区编辑：删除标记列名与标记值。

编辑与保存：

- 修改过的单元格带三角标记，页面出现“有未保存的修改”提示；离开页面时若未保存，弹窗确认。
- 保存时逐行校验：表名合法，角色名在 6 个合法值内。
- 校验通过后调用 `access.save`，在一个事务里写入，随后服务端调用 `MetadataService.reload()`，界面提示“已生效”。
- “恢复默认配置”弹窗确认后调用 `access.resetDefaults`。
- 页面处于编辑中时不自动刷新数据。服务端每 60 秒会自动重载权限表（`metadata.service.ts:52`），不影响尚未保存的编辑。

设计上的一个保证：管理通道不经过权限矩阵（见 6.3），所以即使用户把 `access` 表本身的权限改成禁止所有人，界面仍然可以读回并修改。

### 8.5 数据页

目的：不装数据库客户端就能看到库里有什么。

```
┌──────────────┬──────────────────────────────────────────────────────────
│ 表（12）      │  Moment        行数 15
│ User      8  │  [结构]  [数据]
│ Privacy   8  │  id    userId  date                 content
│ Moment   15  │  1     1       2017-02-08 09:26:00  今天天气很好
│ Comment   10 │  2     2       2017-02-08 10:20:00  学习 APIJSON 中
│ …            │  [复制]                          ‹ 1 2 ›  每页 [50 ▾]
└──────────────┴──────────────────────────────────────────────────────────
```

- 左侧表列表来自 `tables.list`。行数异步加载，大表先显示占位，避免阻塞。
- “结构”标签页展示列名、类型、是否主键、是否自增，来自 `tables.schema`。
- “数据”标签页每页 50 条，最多 200 条，来自 `data.page`。JSON 列格式化后展示。
- 每个单元格有“复制”按钮。
- 首版只读。要修改数据，去调试台发写入请求；这正好也验证了权限配置。

### 8.6 设置页

目的：把 `.env` 里的配置变成表单。

| 分组 | 内容 | 交互 |
|---|---|---|
| 数据源 | SQLite：使用默认演示库，或选择一个 `.db` 文件；MySQL：主机、端口、用户、密码、库名、是否 SSL | “测试连接”调用 `db.testConnection`，显示版本号或失败原因；密码留空表示沿用已保存的值 |
| 服务 | 端口（随机或固定）、全局前缀、启动时自动开始服务、日志级别 | 修改后保存，提示需要重启服务 |
| 外观 | 跟随系统、浅色、深色 | 立即生效 |
| 安全 | 访问密钥：“已生成”状态，提供“重新生成” | 重新生成需确认，提示旧令牌全部失效 |
| 存储 | 数据目录位置 | “打开目录”按钮 |
| 关于 | 版本号 | 无 |

- 保存时如果服务正在运行，且改动的是启动期配置，弹出“需要重启服务才能生效”，提供“立即重启”和“稍后”。
- 切换到 MySQL 时，保存前必须测试连接成功，否则不允许保存。这是为了不把服务置于“看起来在运行、实际全部报错”的状态。

### 8.7 全局反馈规范

| 场景 | 反馈 |
|---|---|
| 操作进行中 | 按钮进入加载态，相关区域显示骨架屏 |
| 操作成功 | 右上角轻提示，2 秒后消失 |
| 操作失败 | 常驻的错误提示条，展示服务端返回的 `msg`，带“查看日志”按钮 |
| 危险操作 | 确认弹窗，说明后果，确认按钮使用危险色 |
| 空数据 | 说明为什么是空的，以及下一步做什么，例如“数据库里还没有表” |
| 服务未运行 | 页首横幅加“启动服务”按钮 |

## 9. 关键流程

### 9.1 首次启动

```
用户双击图标
 → 主进程：单实例锁通过；settings.json 不存在，写入默认值
 → 主进程：生成随机访问密钥，加密写入 secrets.json
 → 监督器：fork 服务进程，建立 RPC，预检默认演示库（文件尚不存在，预检为可创建）
 → 服务：建库并写入演示数据与默认权限（种子模式 auto，表为空所以完整写入）
 → 渲染进程：显示“运行中”；调试台预置第一个示例请求
```

### 9.2 保存权限并生效

```
用户在权限页把 Moment 的 GETS 勾选为包含游客，点击保存
 → 渲染进程：本地校验 → admin.call('access.save', { upsert: [...] })
 → 主进程：校验方法名，经 RPC 转发
 → 服务：事务写入 access 表 → MetadataService.reload() → 返回生效时间
 → 渲染进程：清除未保存标记，提示“已生效”
 → 用户在调试台以游客身份重发 /gets 请求 → 成功
 → 次日打开应用：种子模式为 auto，表非空，不重灌 → 修改仍在
```

### 9.3 切换数据源

```
用户在设置页选择 MySQL，填写连接信息，点击“测试连接”
 → admin.call('db.testConnection', { type: 'mysql', ... }) → 显示 “MySQL 8.0.36”
 → 用户点击“保存”，在弹窗中选择“立即重启”
 → 主进程：加密保存密码；监督器停止服务 → 用新的环境变量 fork 新服务进程 → 预检 → 启动
 → 渲染进程：约 1 秒后恢复“运行中”，数据页显示新库的表，权限页提示若干表未配置
```

### 9.4 带身份调试并查看 SQL

```
用户在调试台选择身份 OWNER、用户 ID 1，发送请求
 → 渲染进程：admin.call('auth.issueToken', { role: 'OWNER', id: 1 }) 取得令牌（有缓存则直接用）
 → 渲染进程：fetch(baseUrl + '/gets', { Authorization: Bearer <令牌>, body })
 → 服务：处理请求，日志附带 requestId，响应头带回 X-Apijson-Request-Id
 → 渲染进程：展示响应；按 requestId 从日志流筛选出 SQL 列表
```

## 10. 数据设计

| 数据 | 位置 | 说明 |
|---|---|---|
| 设置 | `settings.json` | 结构见 7.5；带 `schemaVersion`，升级时由主进程做迁移 |
| 密钥与密码 | `secrets.json` | `safeStorage` 加密后的密文 |
| 演示库或用户选择的 SQLite 文件 | `data/apijson.db` 或用户指定路径 | 归服务端管理，桌面端不直接读写 |
| 调试历史 | 渲染进程 `localStorage` | 最多 100 条 |
| 日志 | 内存环形缓冲 | 最多 2000 条，导出时才落盘 |

## 11. 安全设计

### 11.1 威胁与对策

| 威胁 | 对策 |
|---|---|
| 本机浏览器里的恶意网页访问本地端口 | 只绑定 `127.0.0.1`；随机端口；CORS 白名单只放行渲染进程来源；校验 Host 头，防御 DNS 重绑定；加上第 6.5 节的注入面修复 |
| 恶意请求体利用注入面 | 第 6.5 节 F1 至 F5 |
| 数据库密码、访问密钥泄露 | `safeStorage` 加密存储；密码不回传渲染进程；日志参数默认折叠；导出日志前提示可能含敏感值 |
| 管理通道被滥用 | 只存在于进程间，不监听任何端口；仅在 `LOCAL_ADMIN=1` 时注册；主进程校验方法名白名单 |
| 渲染进程被注入 | 7.4 的安全基线 |
| 供应链 | 依赖锁定版本；打包前移除未使用依赖 |

### 11.2 关于只绑定回环地址

桌面端固定传 `host: '127.0.0.1'`。除了安全上的理由，还有两个好处：

- 不触发 Windows 防火墙对新程序监听非回环地址的首次提示。
- 第 2 章记录的启动停滞推测与该提示有关，绑定回环地址可以规避，但这一点未经验证。

## 12. 打包与发布

### 12.1 服务运行时

首版采用“编译产物加生产依赖”的方式，不做单文件打包：

1. `nest build` 产出 `dist/`。
2. 用 npm 按服务端 `package.json` 安装生产依赖到 `server-runtime/node_modules`，带 `--omit=dev --ignore-scripts`。
3. `server-runtime/` 整体复制为安装包内的 `resources/server/`。

原因是 pnpm 的 `node_modules` 是符号链接结构，直接拷贝容易出问题。前提是 6.7 的依赖清理已完成，否则 `sqlite3` 的原生文件会被带进安装包。

单文件打包（esbuild 或 webpack）列为后续优化。现有 `build:prod` 脚本依赖的 `webpack.config.js` 已不存在，不能直接使用。

### 12.2 打包配置

```yaml
appId: com.apijson.desktop
productName: APIJSON Desktop
directories:
  output: release/
files:
  - out/**              # 主进程、预加载、渲染进程产物
extraResources:
  - from: server-runtime/
    to: server/
win:
  target: [nsis, portable]
nsis:
  oneClick: false
  allowToChangeInstallationDirectory: true
```

### 12.3 分发

- 产物：`APIJSON-Desktop-Setup-x.y.z.exe` 与便携版。
- 渠道：内部共享目录。首版不做签名与自动更新，按本次评审的结论后补。

## 13. 测试策略

| 层级 | 范围 | 工具 |
|---|---|---|
| 服务端单元测试 | `createServer` 的端口、主机、CORS、Host 校验；种子三种模式；`testConnectionWith`；安全修复 F1 至 F5 | Vitest，在现有工程内 |
| 服务端通道测试 | 12 个管理方法的参数校验与返回结构 | Vitest，进程内直接调用服务类 |
| 桌面单元测试 | `SettingsStore` 读写与迁移；监督器状态迁移（用假的子进程）；IPC 方法名白名单 | Vitest |
| 桌面端到端测试 | 启动到运行中；调试台发请求并看到 SQL；权限页保存后请求结果改变 | Playwright |
| 手工验证 | 成功标准 S1 至 S5；MySQL 真实连接 | 检查清单 |

现有 311 个用例保持通过是硬约束（S6）。

## 14. 实施路线图

工作量为估计，未经验证。

| 里程碑 | 内容 | 完成标志 | 人日 |
|---|---|---|---|
| M0 服务端前置 | 安全修复 F1 至 F5；`createServer`；种子策略；请求关联；管理通道；依赖清理 | S6、S7 通过 | 6 至 9 |
| M1 桌面骨架 | 桌面工程；主进程；服务监督器；服务页；日志面板；设置页；打包冒烟 | S1；O1、O2、O3、O6 可用 | 4 至 6 |
| M2 调试台 | 请求编辑与发送；响应展示；身份令牌；历史；SQL 关联 | S3、S4；O4、O5 可用 | 4 至 6 |
| M3 权限与数据 | 权限页；数据页 | S2、S5；O7、O8 可用 | 4 至 6 |
| M4 收尾 | 安装包；使用说明；全量回归 | S6、S7 | 2 至 3 |
| 合计 | | | 20 至 30 |

依赖关系：M0 先行。M1 依赖 M0 中的 `createServer` 与管理通道；M2、M3 依赖 M1。M2 与 M3 可以并行。

实施时每个里程碑单独编写实施计划，本方案是各计划共同的上位设计。

不计入上表，建议在 M1 开始前先花 1 天做打包验证：用 electron-builder 打出安装包，确认安装、启动、关闭全流程，以此排除回退到方案 B 的必要。

## 15. 风险与已定事项

### 15.1 风险

| # | 风险 | 应对 |
|---|---|---|
| R1 | 启动偶发停滞的原因未定位 | M1 的打包验证里在目标机器上复核冷启动耗时（S1） |
| R2 | 打包后服务产物在 Electron 内置 Node 上行为与开发态不同 | 1 天的打包验证专门覆盖这一点；不通过则回退到方案 B |
| R3 | MySQL 场景下权限表结构与演示库不完全一致 | `access.save` 写入前读取表结构，只写存在的列 |
| R4 | 安全修复 F5 可能影响现有合法表达式 | 每条收紧规则都配对偶用例：一个必须拒绝，一个必须通过 |
| R5 | 官方协议缺口影响“用它测试官方前端”的体验 | 不在本方案范围，已在审计中单列 |
| R6 | `safeStorage` 在个别机器上不可用 | 降级为每次输入密码（见 7.5） |

### 15.2 已定事项与二期候选

本次评审已确定：

- 定位为团队内部开发工具，Windows 优先。
- 调试台首版只连接内嵌服务。架构上预留了“连接配置”的扩展点：`server.getStatus()` 返回的 Base URL 是调试台唯一依赖的服务标识，后续接远程服务器时只需增加一个来源类型。
- 首版界面化范围是 8.1 的 8 项操作。

二期候选，按价值排序：

1. 请求结构规则编辑（必填、禁止、唯一字段）。
2. SQL 控制台与数据编辑。
3. 请求集合、配置与数据的导入导出、重置演示数据。
4. 远程 APIJSON 服务器连接；通用 HTTP 调试。
5. 代码签名与自动更新。
6. macOS 与 Linux 安装包。
7. 托盘、复制等价启动命令。

## 附录：术语

| 术语 | 含义 |
|---|---|
| 桌面壳 | Electron 应用本身，包括主进程、预加载脚本、渲染进程 |
| 内嵌服务 | 运行在 utilityProcess 里的 NestJS APIJSON 服务 |
| 管理通道 | 主进程与内嵌服务之间的进程间 RPC，不走 HTTP |
| 权限矩阵 | `access` 表，记录每张表每种操作允许哪些角色 |
| 访问身份 | 调试台发请求时使用的角色与用户 ID，对应一个 JWT |
| 种子 | 首次建库时写入的演示数据与默认权限配置 |

## 附录：实施记录（2026-12-10）

实施过程中发现本设计有十九处需要修订，均已按下列方式落地。验证结论见《2026-12-09-142408-APIJSON桌面版实施计划.md》文末的“实施结果”。

| 章节 | 原设计 | 实际实现 | 原因 |
|---|---|---|---|
| 6.1 | 未涉及跨域响应头 | CORS 响应显式暴露 `X-Apijson-Request-Id` | 浏览器跨域默认不暴露自定义响应头，调试台读不到请求标识 |
| 6.1 | 未写明 `admin` 的形态 | 对象，调用方式为 `admin.call(method, params)` | 函数形态下 `admin.call(...)` 会命中 `Function.prototype.call`，极易误用 |
| 6.3 | 12 个方法，模块仅桌面模式注册 | 13 个方法，新增 `system.initSchema`；模块始终注册，是否暴露由运行时的 `LOCAL_ADMIN` 决定 | 用户的 MySQL 库里可能没有权限表；始终注册便于测试 |
| 6.6 | 只提到查询路径附带请求标识 | 事务路径（新增、更新、删除）同样输出带请求标识的 SQL 日志 | 写入请求原先关联不到 SQL，核对 S3 时发现 |
| 7.2 | 连接预检只在启动流程内 | 管理通道支持服务未运行时测试连接，临时拉起进程，用完即结束 | 数据源填错导致服务起不来后，设置页仍要能验证新配置 |
| 7.3 | `app` 含平台、版本、打开外链、定位文件；`secrets` 只有写入密码 | 改为 `app.getInfo`、`chooseSqliteFile`、`openUserDataFolder`；新增 `secrets.hasPassword`；测试连接支持沿用已保存的密码 | 设置页需要选择文件、打开目录、显示密码是否已保存 |
| 8.2 | 服务页含“最近日志”区块 | 未单独实现 | 底部日志面板常驻且同源 |
| 8.3 | 6 个示例请求 | 9 个，均对真实服务逐个验证 | 增加关联查询、统计数量、游客被拒三个场景 |
| 5.1 | 未写明页面加载地址 | 有开发服务器环境变量时用它，否则用 `app://apijson-desktop` | 未打包直接运行构建产物时也要能加载页面 |
| 6.7 | 移除未被引用的运行时依赖 | `class-validator` 与 `class-transformer` 保留 | 全局 `ValidationPipe` 在运行时动态加载它们 |
| 12.2 | 资源复制一条规则 | 两条，分别复制 `server-runtime` 与它的 `node_modules` | electron-builder 会丢弃来源根目录下名为 `node_modules` 的子目录 |
| 7.3 | 未规定失败如何跨进程传递 | 主进程把结果封装成对象返回，页面一侧还原成带错误码的 Error | Error 无论跨进程还是跨上下文隔离桥都只保留消息，错误码会丢失；权限页因此识别不出“权限表缺失” |
| 8.6 | MySQL 表单的 SSL 开关只影响连接测试 | 开关下发给服务端，并接入连接池；启用时不校验证书链 | 开关原先对实际连接不起作用 |
| 6.2 | 未规定日期时间的返回格式 | 连接池按库内字符串返回日期时间 | 与 SQLite 及官方返回格式一致，否则会被驱动转成 UTC 字符串并发生时区偏移 |
| 13 | 测试策略只有 SQLite，MySQL 仅靠手工验证 | 新增服务端 `test:mysql`（134 个接口用例在 MySQL 上重跑，另有 18 个集成用例）、桌面端 `e2e:mysql`，以及直接驱动打包产物的端到端运行 | MySQL 上测出 10 个 SQLite 上测不出的缺陷 |
| 1.3 | 官方协议缺口不在本方案内 | 保持不处理。验证中发现 `key}{` 的实现与官方不一致（官方是子查询 EXISTS），已记录 | 属于协议缺口，应与其他缺口一并处理 |
| 6.5 | 安全修复只列了 F1 至 F5 | 独立评审后另修复四类问题：`@null` 与假删标记列名走白名单；`@from` 子查询逐表鉴权，表名与列名走白名单；JOIN 副表按请求方法鉴权；FULL JOIN 的 `total` 对两段计数求和 | 前三类都能被低权限用户复现：越权读到 `Privacy` 的密码，或对无权限的表做条件推理 |
| 5.6 | 崩溃后自动重启最多 3 次 | 稳定运行的判定不再把“尚未启动完成”当作 0 时刻 | 原实现下，进程反复崩溃于启动阶段时会以约 1 秒的间隔无限重启 |
| 7.4 | CORS 白名单为页面来源与开发来源 | 开发服务器来源只在开发态放行，打包版只放行应用自身的协议来源 | 打包版里开发来源没有任何用途，却会让本机 5173 端口上的任意页面跨域读取内嵌服务 |
| 8.3 | 未考虑全局前缀 | 服务状态随带全局前缀；调试台按接口根地址发请求，顶部栏与服务页展示、复制的地址也带前缀；Swagger 仍挂在来源根路径 | 设置页提供全局前缀选项，原实现下一旦配置，调试台的请求全部 404 |
