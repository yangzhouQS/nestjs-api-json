# APIJSON Desktop

APIJSON NestJS 服务的 Windows 桌面版。应用把 NestJS 服务作为独立子进程内嵌运行，提供调试台、权限管理、数据管理与服务监督界面，安装后开箱即用，无需单独部署服务端。

## 开发环境要求

- Node.js 22.13 及以上
- pnpm 10

## 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm install` | 安装依赖 |
| `pnpm dev` | 开发模式启动（服务端加载 `../nestjs-apijson-server/dist`） |
| `pnpm build` | 构建主进程、预加载与渲染进程产物到 `out/` |
| `pnpm typecheck` | TypeScript 类型检查（含 e2e 与配置文件） |
| `pnpm test` | 单元测试（Vitest） |
| `pnpm smoke` | 冒烟验证（真实服务端） |
| `pnpm smoke:fixture` | 冒烟验证（对接假服务，不需要真实服务端） |
| `pnpm e2e` | Playwright 端到端测试 |
| `pnpm e2e:mysql` | Playwright 端到端测试（MySQL 场景，需要环境变量 `APIJSON_E2E_MYSQL_PORT`） |
| `pnpm pack:server` | 打包服务端运行时到 `server-runtime/` |
| `pnpm dist` | 生成 NSIS 安装包与便携版（输出到 `release/`） |
| `pnpm dist:dir` | 只生成解压目录（`release/win-unpacked/`），不产出安装包 |

`pnpm smoke -- --exe=<路径>` 用来验证打包产物：不启动开发态 electron，而是直接运行指定的可执行文件（如 `release/win-unpacked/APIJSON Desktop.exe`）并执行同样的冒烟检查，成功时打印 `SMOKE OK（打包产物，...）`。

设置环境变量 `APIJSON_E2E_EXECUTABLE`（如 `release/win-unpacked/APIJSON Desktop.exe`）后，`pnpm e2e` 与 `pnpm e2e:mysql` 会直接驱动该打包产物，而不是开发态。

`pnpm e2e:mysql` 会在目标 MySQL 上重建一个验证库（库名默认 `apijson_desktop_e2e`，可用 `APIJSON_E2E_MYSQL_DATABASE` 改），连接信息用 `APIJSON_E2E_MYSQL_HOST`、`APIJSON_E2E_MYSQL_PORT`、`APIJSON_E2E_MYSQL_USER`、`APIJSON_E2E_MYSQL_PASSWORD` 指定，结束后删除验证库。

## 目录结构

```
├── src/             桌面应用源码（主进程、预加载、渲染进程）
├── shared/          主进程与渲染进程共享代码
├── scripts/         冒烟脚本与服务端运行时打包脚本
├── e2e/             Playwright 端到端测试
├── e2e-mysql/       Playwright 端到端测试（MySQL 场景）
├── test/            测试夹具（假服务等）
├── out/             electron-vite 构建产物（打包时进入 app.asar）
├── server-runtime/  服务端运行时（编译产物 + 生产依赖，pack:server 生成）
├── release/         electron-builder 打包产物（安装包、便携版、解压目录）
├── electron-builder.yml  打包配置
└── playwright.config.ts  端到端测试配置（MySQL 场景用 playwright.mysql.config.ts）
```

## 数据目录

- 默认位置：`%APPDATA%\apijson-desktop`（可用环境变量 `APIJSON_DESKTOP_USER_DATA` 覆盖，冒烟与端到端测试即使用它指向临时目录）。
- 里面的应用文件：
  - `data/apijson.db`：内嵌服务的数据库（表结构与种子数据）。
  - `secrets.json`：经系统安全存储加密后的访问密钥与 MySQL 密码（密码永不回传界面）。
  - `settings.json`：数据源、端口、前缀、主题等普通设置。
  - 其余（`Cache/`、`Local Storage/`、`Preferences` 等）为 Chromium 渲染进程的常规用户数据，可安全删除，应用会自动重建。

## 调试台可视化请求构建器

调试台提供两种编辑请求的方式，二者始终双向同步，JSON 是唯一事实来源：

- **构建器**：从左侧表目录选表，按分区（字段 / 条件 / 排序 / 分页 / 关联 / 写入表单）点选生成请求；改动立即写回 JSON 文本。
- **JSON**：沿用 CodeMirror 编辑器，手工改动会立即重建构建器的模型；JSON 有语法错误时构建器停用并提示原因。

要点：

- 端点与形态联动：单对象对应 `get`/`head`，数组对应 `gets`/`heads`；读取端点与写入端点之间切换时数组形态自动变为单对象。历史回填不触发改写。
- 14 个常用运算符按列类型过滤（日期时间列无模糊/正则，布尔列无介于）；目录外写法（`<>`、`}{`、`*~`、`[`、`{`、子查询、`@` 指令等）原样保留在 JSON 中，构建器顶部会提示条数。
- 未完成的条件行、排序行或分页输入只存在于界面草稿，不写入文本，此时发送按钮禁用。
- 更新请求里只有 `id` 列可以用裸键“等于/为空”定位；其它列的“等于”写成单元素的属于（如 `uuid{}:["abc"]`）。
- 新增表单必填列（非可空、非自增）未填时发送禁用；点击“添加一行”进入批量写法，单行时不生成数组。
- 关联支持子表与五种连接（应用/左/内/右/全）；候选与字段指向由外键推断预填，均可手动修改。
- 权限提示：表目录与节点头部按当前身份标记不可读（锁）与未配置权限（可跳转权限页）的表。
- 样本语料在 `test/fixtures/request-samples.json`（44 条），端到端测试会按标注的身份逐条真实发送。

## 已知限制

- 未做代码签名，也未实现自动更新。
- 仅支持 Windows x64。
- 调试台只连接内嵌服务，不能指向外部 APIJSON 服务地址。
- 构建器不覆盖 `crud` 端点与数组写法下的写请求；子查询、`@combine` 等高级写法只在 JSON 中编辑。
