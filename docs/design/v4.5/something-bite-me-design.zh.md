# something bite me 插件设计

[English](something-bite-me-design.md) | 中文

状态：设计已决定，待实现；不实施插件、不改产品代码。｜2026-12-31｜来源：用户要求记录 agent 执行过程中的冲突、模糊点、过度思考、意外发现与阻塞。审阅回执见 `.dsh/scratch/2026-12-31-something-bite-me-design-review.md`；用户已在回执 C1–C9 上拍板，实现按本文执行。用户随后决定不做查询或导出界面，只新增 AI 可调用的只读导出工具 `bite_export`。

## 目的

给 agent 一个专门的记录工具，把执行过程中遇到的冲突、模糊点、过度思考、意外发现和阻塞明确写下来，并写清当时先怎么决定。目的是暴露问题和假设，不让模糊理解被当成确定结论，也不让临时决定消失在过程里。这个工具只记录，不代替决策、不自动修复、不阻塞执行。

## 插件形态与命名

设计稿使用插件显示名 `something bite me`，采用自研可拆装 bundle，预置进产物并在 Web/Desktop 默认安装。

- 功能包：`@deepseek-ai/dsh-tool-bite-report`，目录 `packages/uitstalie/tool-bite-report/`，插件行 id `tool-bite-report`；通过 `ctx.dafeiyu.register` 注册贡献，声明 `minRole: 'subagent'`，让 root 与子 agent 都拿到 `bite_report` 与 `bite_export`；两个工具定义都声明 `lease: 'exempt'`（读写都在仓库外的反馈库）。
- 客户端提醒包：`@deepseek-ai/dsh-client-ui-bite-report`，目录 `packages/uitstalie/ui-bite-report/`，插件行 id `ui-bite-report`；只在 Web/Desktop 客户端运行，负责 turn 收尾的用户可见提醒。
- bundle 包：`@deepseek-ai/dsh-uitstalie-bite-report`，目录 `packages/uitstalie/bite-report-bundle/`；`dsh.bundle.patch` 插入 `tool-bite-report` 与 `ui-bite-report` 两行，`dsh.bundle.requires` 只声明依赖 `@deepseek-ai/dsh-uitstalie-fwk-core`，`dependencies` 与 `bundledDependencies` 包含上述两个功能包。
- 数据目录名：`tool-bite-report`，取功能包名去掉 `@deepseek-ai/dsh-` 前缀，与包名保持一致。
- 不提供插件设置页，也不提供查询或导出界面；bundle 只提供 `bite_report` 与 `bite_export` 两个模型工具、turn 收尾提醒和插件展示元数据。用户要查看或导出反馈记录时，直接让 AI 调用 `bite_export`。
- 中英文界面文本与其他随包语言按仓库规范提供：bundle 的 `locale/` 提供 `en`、`zh`、`ja`、`es`、`fr`、`de`、`ru`、`pt` 八种元数据，客户端提醒文案放在客户端包的本地化字典中；模型可见的工具描述用英文，插件展示标题用句式大小写的 `Something bite me`。

## 工具

- 工具名：`bite_report`（记录）与 `bite_export`（只读导出），都在 `@deepseek-ai/dsh-tool-bite-report` 的同一个 `ctx.dafeiyu.register` 贡献中注册，`minRole: 'subagent'`，两个工具都声明 `lease: 'exempt'`。
- `bite_report` 调用一次记录一条问题；记录写入全局 SQLite 数据库，位置、字段与表结构见「存储」。
- `bite_report` 只有模型自愿调用；不做强制记录、不拦截其他工具、不检查漏记，未记录不判失败。
- `bite_export` 的定义见「导出工具」。

## 五类记录与类别标识

| 机器枚举 `kind` | 中文标签 | 英文标签 | 记录内容 |
|---|---|---|---|
| `conflict` | 冲突 | conflict | 进行什么时，发现哪两条文档、规则或决策在哪里冲突，当前先按什么处理。 |
| `unknown` | 模糊点 | unknown | 在哪个具体步骤发现规则或信息有模糊点，当前先怎么决定。 |
| `overthinking` | 过度思考 | overthinking | 因为什么原因反复思考，最后决定什么。 |
| `accident_finding` | 意外发现 | accident finding | 执行什么时发现新情况与原有假设不一致，当前怎么决定。 |
| `block` | 阻塞 | block | 执行什么时遇到阻塞，卡在哪里，当前先采取什么处理。 |

机器枚举统一为英文下划线标识，`overthninking` 更正为 `overthinking`，`accident finding` 的机器标识为 `accident_finding`。显示标签与机器枚举分离，由各 locale 提供；展示时用 `<locale 标签>：<detail>`，全角冒号固定，调用方只传枚举与说明，不自行拼前缀。

## 调用约定与工具 schema

输入为结构化字段，参数表如下：

| 参数 | 类型 | 必填 | 规则 |
|---|---|---|---|
| `kind` | string，五类枚举之一 | 是 | 只接受 `conflict`、`unknown`、`overthinking`、`accident_finding`、`block`。 |
| `detail` | string | 是 | 先 trim 首尾空白，再要求非空；保存 trim 后的文本，不翻译、不改写；UTF-8 字节数不超过 16384。 |
| `evidence` | string | 否 | 纯文本证据或引用，如文件路径、行号、提交号，不建结构化引用字段；trim 后为空视为未提供；UTF-8 字节数不超过 8192。 |

成功时 `execute` 返回规范 JSON 值，由 `output.schema` 约束：`{ "status": "recorded", "id": <整数>, "createdAt": "<ISO 8601 UTC 时间>", "path": "<解析后的数据库文件绝对路径>" }`。`output.render` 生成一行模型可见提示，例如 `Recorded bite report #<id> (<kind>).`；字面值由快照固定。`status` 只有成功值 `recorded`，失败不返回 `status: failed` 之类的成功值。

失败一律抛出，按仓库工具规范返回工具失败，不包装成成功：

- 参数缺失、`kind` 不在枚举、`detail` trim 后为空或超长、`evidence` 超长：抛 `ToolArgsError`，错误码 `INVALID_ARGS`，不写任何记录。
- 调用没有所在会话（`exec.agent` 缺失）：抛 `BiteReportError`，错误码 `BITE_REPORT_SESSION_MISSING`。
- 数据库写入在忙等窗口内拿不到写锁：抛 `BiteReportError`，错误码 `BITE_REPORT_STORAGE_BUSY`。
- 目录创建、数据库打开、schema 版本不兼容或损坏、权限、磁盘与写入失败：抛 `BiteReportError`，错误码 `BITE_REPORT_STORAGE_FAILED`，错误信息保留原因，不删除或覆盖已有数据库。
- 写入前 `exec.signal` 已取消：按仓库约定传播 `AbortError`，不写记录。

工具失败只作为这次工具调用的失败结果返回给模型，不中断主任务与当前 turn，也不回滚已成功的其他记录；成功插入与失败返回一一对应。

## 导出工具

`bite_export` 让 AI 直接在对话里把反馈记录导出并展示或转交给用户；它不提供界面、不写导出文件，只返回规范 JSON 与模型可见文本。

- 归属与权限：与 `bite_report` 同属 `@deepseek-ai/dsh-tool-bite-report` 功能包和同一个 `ctx.dafeiyu.register` 贡献，`minRole: 'subagent'`，root 与子 agent 可用；工具定义声明 `lease: 'exempt'`。bundle 仍只插入 `tool-bite-report` 与 `ui-bite-report` 两行，不新增包或插件行。
- 数据来源：只读打开 `bite_report` 写入的同一个全局 SQLite 数据库（同一路径解析与 `busyTimeoutMs`）；只查询 `bite_reports` 表，不读 Session 日志，不从其他来源拼装内容，不新增事实源。
- 只读约束：用只读连接打开已有数据库（`DatabaseSync` 的只读选项），不创建文件或目录、不写表、不改 `PRAGMA`、不建 schema、不迁移、不删除记录、不写任何文件；也不触发提醒。数据库文件不存在时按「暂无记录」返回成功空结果，不创建数据库。
- 并发：每次调用短暂打开只读连接，设置 `busy_timeout`，执行一次带筛选与 `ORDER BY id ASC LIMIT limit + 1` 的查询，随后关闭连接；不持有跨调用连接，不获取写锁。数据库在 `busyTimeoutMs` 内仍忙时按读取失败处理。

参数表：

| 参数 | 类型 | 必填 | 规则 |
|---|---|---|---|
| `kind` | string，五类枚举之一 | 否 | 只返回该 `kind` 的记录；省略返回全部类别。 |
| `session` | string | 否 | 只返回 `session` 与此值精确相等的记录；trim 后为空视为参数错误。 |
| `since` | string，带时区的 ISO 8601 时间 | 否 | 只返回 `created_at` 不早于该时刻的记录（含边界），规范化为 UTC 后比较。 |
| `until` | string，带时区的 ISO 8601 时间 | 否 | 只返回 `created_at` 不晚于该时刻的记录（含边界），规范化为 UTC 后比较。 |
| `after_id` | integer | 否 | 只返回 `id` 大于该值的记录；非负安全整数，默认从 0 之后开始。 |
| `limit` | integer | 否 | 每页条数，1 到 100，默认 50。 |

排序为 `id` 升序，即记录追加顺序。筛选条件同时给出时取交集；`since` 晚于 `until` 时抛 `INVALID_ARGS`。参数缺失或类型错误由工具 schema 校验拒绝；`kind` 不在枚举、`session` 为空、`since`/`until` 不是带时区的合法 ISO 8601 时间或 `since` 晚于 `until`、`after_id` 不是非负安全整数、`limit` 不是 1 到 100 的整数，都抛 `ToolArgsError`，错误码 `INVALID_ARGS`，不打开数据库。

成功时 `execute` 返回规范 JSON 值，由 `output.schema` 约束：

```json
{
  "status": "exported",
  "path": "<resolved absolute database file path>",
  "count": 1,
  "has_more": false,
  "next_after_id": null,
  "records": [
    {
      "id": 1,
      "created_at": "2026-12-31T10:00:00.000Z",
      "session": "<session id>",
      "workspace": "<workspace id or no_workspace>",
      "kind": "conflict",
      "detail": "<original explanation text>",
      "evidence": "<original evidence text or null>",
      "schema_version": 1
    }
  ]
}
```

- `records` 每条固定包含 `id`、`created_at`、`session`、`workspace`、`kind`、`detail`、`evidence`、`schema_version`，与数据库字段一一对应，不翻译、不改写、不截断；`evidence` 未记录时为 `null`。
- `count` 是本页返回条数；查询多取 1 条判断 `has_more`，为 `true` 时 `next_after_id` 是本页最后一条记录的 `id`，调用方把它作为下一页的 `after_id`；没有更多时为 `false` 且 `next_after_id` 为 `null`。新写入的记录 `id` 更大，分页期间新增记录不会造成重复或漏读已有记录。
- 空库、数据库文件不存在或没有符合筛选条件的记录：返回成功值，`status` 为 `exported`，`records` 为空数组，`count` 为 0，`has_more` 为 `false`，`next_after_id` 为 `null`；不创建数据库、文件或目录。`status` 只有成功值 `exported`，失败不返回成功值。
- `output.render` 生成便于 AI 直接展示或转交用户的多行文本：先一行汇总（返回条数、是否还有下一页及下一页的 `after_id`）和数据库路径，再逐条列出全部字段的标签与原文，`evidence` 为 `null` 时写明无证据；无记录时输出一行无记录提示。字面值由模型可见文本快照固定。

失败一律抛出，不包装成成功：

- 参数校验失败：抛 `ToolArgsError`，错误码 `INVALID_ARGS`，不读数据库。
- 读取等待锁超过 `busyTimeoutMs`：抛 `BiteExportError`，错误码 `BITE_EXPORT_STORAGE_BUSY`。
- 数据库文件存在但打开失败、不是本插件的数据库（`application_id` 不匹配或缺少 `bite_reports` 表）、`user_version` 不受当前构建支持、损坏、权限或读取失败：抛 `BiteExportError`，错误码 `BITE_EXPORT_STORAGE_FAILED`，错误信息保留原因；不修改、不迁移、不删除、不重建数据库。
- 读取前或读取中 `exec.signal` 已取消：按仓库约定传播 `AbortError`，不返回部分结果、不写任何内容。
- `bite_export` 不需要调用会话归属，`exec.agent` 缺失不报错。

导出失败只作为这次调用的失败结果返回给模型，不中断主任务与当前 turn；导出不改变任何记录，也不影响后续 `bite_report` 写入与提醒。

## 记录内容

- `conflict`：进行什么时，发现哪两条文档、规则或决策在哪里冲突，当前先按什么处理。
- `unknown`：在哪个具体步骤发现规则或信息有模糊点，当前先怎么决定。
- `overthinking`：因为什么原因反复思考，最后决定什么。
- `accident_finding`：执行什么时发现新情况与原有假设不一致，当前怎么决定。
- `block`：执行什么时遇到阻塞，卡在哪里，当前先采取什么处理。

## 存储

- 记录位置：用 `dshPath('data', 'tool-bite-report', 'bite-reports.sqlite')` 解析；默认 `~/.dsh/data/tool-bite-report/bite-reports.sqlite`，当前账户为 `C:\Users\TS\.dsh\data\tool-bite-report\bite-reports.sqlite`。类别选 `data`，因为记录是用户要导出查看的反馈，丢失算丢失用户内容；不再使用 `temp`，不再写 `.dsh/temp`。文档中的路径写符号路径，当前账户示例只作说明，实现不得硬编码账户路径，必须尊重 `$DSH_HOME` 覆盖。
- 数据库引擎：Node 内置 `node:sqlite` 的 `DatabaseSync`，一个专用 SQLite 数据库文件；不引入外部依赖。打开数据库时启用 `PRAGMA journal_mode=WAL`。插件 Config 提供 `busyTimeoutMs`（正整数毫秒，默认 5000）作为 `PRAGMA busy_timeout`，从 `cordis.yml` 可改；无设置页。
- 权威源：全局 SQLite 数据库是唯一权威反馈记录。Session 日志里自然会有工具调用与结果事件（包括 `bite_export` 返回给模型的内容），但插件不把 Session 日志当作第二份反馈事实源，不从中读取、导出或统计反馈内容；导出只查询 SQLite 数据库，提醒的触发只判断本 turn 是否有成功的 `bite_report` 调用，不读取反馈内容，提醒本身是纯视觉内容，不进入 Session 日志。

## 数据库结构与字段

表名 `bite_reports`，初始 `SCHEMA_VERSION = 1`，表结构如下：

```sql
CREATE TABLE bite_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  session TEXT NOT NULL,
  workspace TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('conflict', 'unknown', 'overthinking', 'accident_finding', 'block')),
  detail TEXT NOT NULL CHECK (length(trim(detail)) > 0),
  evidence TEXT,
  schema_version INTEGER NOT NULL
);
CREATE INDEX bite_reports_created_at ON bite_reports (created_at);
CREATE INDEX bite_reports_session ON bite_reports (session);
```

字段含义：`id` 为自增整数主键，返回给模型并随记录永久保留；`created_at` 为写入时的 UTC ISO 8601 时间；`session` 为调用会话 id（root 或子 agent 各自的会话 id）；`workspace` 为工作区 id，取不到时写字面量 `no_workspace`；`kind` 为五类机器枚举；`detail` 为 trim 后的说明原文；`evidence` 为可选的 trim 后纯文本，未提供或为空时为 NULL；`schema_version` 为该行写入时的数据库 `SCHEMA_VERSION`。数据库文件还使用 `PRAGMA application_id` 写入固定应用标识，用 `PRAGMA user_version` 保存 `SCHEMA_VERSION`。

每个 `bite_report` 调用追加一行；`id` 与 `created_at` 由同一次插入产生。

## 工作区与会话归属

- `session` 取 `String(exec.agent.session.id)`；子 agent 正常可调用，记录自己的会话 id。
- 工作区通过可选服务 `workspaceRegistry`（用 `ctx.get('workspaceRegistry')` 读取）解析：先找 `sessionIds` 包含当前会话 id 的工作区，否则按会话 `cwd` 的规范路径匹配注册工作区的主目录；服务未挂载、没有匹配或路径不可解析时写 `no_workspace`，不报错、不因工作区解析失败让记录失败。

## 并发、迁移与保留

- 并发与原子性：每次调用短暂打开连接，确保目录与 schema 后，在 `BEGIN IMMEDIATE` 事务中执行单条 `INSERT` 并提交，随后关闭连接；同进程调用被同步驱动串行，跨会话或跨进程通过 SQLite 写锁串行。等锁超过 `busyTimeoutMs` 时抛 `BITE_REPORT_STORAGE_BUSY`，不写半条记录；事务失败回滚。`node:sqlite` 同步写入会短暂阻塞事件循环，本工具调用频率低，接受这一代价。连接不跨调用持有，插件卸载或 HMR 不留下活动句柄。
- 迁移：首次打开读取 `PRAGMA user_version`。为 0 时在事务中建 v1 表、索引，写入 `application_id` 并设 `user_version = 1`；小于 `SCHEMA_VERSION` 时按版本顺序在事务中逐步迁移，失败回滚并抛 `BITE_REPORT_STORAGE_FAILED`，不留下半迁移库；大于当前构建的 `SCHEMA_VERSION` 或 `application_id` 不匹配时拒绝打开并报错，不降级、不删除、不重建。迁移只前进，`SCHEMA_VERSION` 单调递增。
- 目录与文件：父目录不存在时创建；路径被目录占用、数据库损坏或无法打开时直接失败，不覆盖原文件。
- 保留与清理：默认永久保留全部记录，不设过期时间、不自动删除或裁剪。bundle 在 `dsh.bundle.cleanup` 中声明 `data/tool-bite-report` 为可选的卸载清理项，默认保留，只有用户在卸载清理计划中显式勾选才删除，插件运行期间从不清理。数据库会随记录增长；将来若需要保留期限或自动清理，需另立设计并给出用户同意与导出策略。

## 提醒

- 触发条件：客户端提醒包读取会话原始事件流，在 `turn/end` 检查本 turn 是否至少有 1 次成功的 `bite_report` 调用（直接调用看 `tool/call` 与对应的成功 `tool/result`，PTC 嵌套调用看 `name === 'bite_report'` 且 `isError === false` 的 `tool/ptc-dispatch`）；有则提醒，没有则不提醒。成功调用 `bite_export` 不触发提醒。
- 频率：每个含成功记录的 turn 至多提醒一次；同一 turn 多条记录合并为一条并与成功条数一起显示；无成功记录的 turn 不提醒；历史回放不回填、不补发；提醒状态不持久化，不写数据库，也不写 Session 日志（纯视觉内容不进入会话日志）。
- 用户可见表面：Web/Desktop 客户端在 `shell.overlay` 使用共享 `Toast` 原语显示窗口内 toast，不新增系统桌面通知分类，也不复用现有四类桌面通知。headless/SDK 未挂载客户端 UI 时没有 toast。
- 文案与 locale：toast 文案由客户端包的本地化字典拥有，使用 `{count}` 占位符；英文用句式大小写，其他随包 locale 一并提供。文案提示用户可以直接让 AI 把反馈记录导出来查看，不再包含数据库路径，也不再引导用户使用 SQLite 工具或数据库查看器。
- 只提示用户可以请 AI 导出查看，不提供查询、导出按钮或界面；提醒本身不展示导出内容。

## 预置与默认安装

- 在 `scripts/build-plugin-packages.ts` 的 `PLUGIN_BUNDLES` 中加入 bundle 目录、包名和它打包的两个依赖；构建把 bundle 与内部包打成 `apps/cli/plugin-packages/` 下的 tarball，并写入 `bundled-plugins.json` 描述（`name`、`version`、`file`、`bytes`、`integrity` 与从 bundle locale 读出的展示元数据）；Desktop 打包把 `plugin-packages/` 复制到产物。
- 在 `packages/util/bundled-plugins/src/index.ts` 的 `DEFAULT_BUNDLED_PLUGINS.web` 与 `.desktop` 列表中加入 `@deepseek-ai/dsh-uitstalie-bite-report`；现有 `ensureDefaultBundledPlugins` 负责首次安装、随 DSH 版本升级、记录 `.dsh-bundled-plugins.json` 并保留用户显式移除，按 `dsh.bundle.requires` 先安装 FWK core。
- 自研 bundle 的 `package.json` 包含 `dsh.bundle.patch`、`dsh.bundle.requires`、`dsh.bundle.cleanup`、`icon.svg`、`locale/*.json` 导出与 `files`；`cordis.patch.yml` 只插入工具行与客户端提醒行。

## 落地涉及的文件范围

本次只更新设计文档，不实施下列代码；下列范围供后续实现派发：

- 新增功能包 `packages/uitstalie/tool-bite-report/`：`package.json`、`tsconfig.json`、`src/index.ts`、`src/types.ts`、`src/store.ts`、`bite_report` 与 `bite_export` 的工具与错误定义、`bite_export` 只读查询实现、`README.md` 与 `README.zh.md`、`tests/`（含工具 schema/失败码、导出参数校验、空库/缺文件、只读不建库不改库、筛选与分页、数据库 schema/迁移/并发、真实组合测试与模型可见文本快照）。
- 新增客户端包 `packages/uitstalie/ui-bite-report/`：`package.json`（含 `dsh.client`）、`tsconfig.json`、`tsdown.config.ts`、`src/index.ts`、`src/client/`、本地化字典（提醒文案引导用户让 AI 导出）、`README.md` 与 `README.zh.md`、`tests/`。
- 新增 bundle 包 `packages/uitstalie/bite-report-bundle/`：`package.json`、`cordis.patch.yml`、`icon.svg`、`locale/{en,zh,ja,es,fr,de,ru,pt}.json`、`src/index.ts`、`tests/`、README 配对与 sidecar。
- 接线与预置：`scripts/build-plugin-packages.ts`、`packages/util/bundled-plugins/src/index.ts` 及其测试快照；`packages/uitstalie/README.md` 与 `README.zh.md`、sidecar 登记新包；生成目录与快照按仓库构建脚本更新。
- 需要检查 Web/Desktop 默认 preset 的 tool-face 不会隐藏 `bite_report` 与 `bite_export`，若会隐藏则在对应 preset 与文档中显式保留。

## 未定项

- 后续 UI 方向：在侧栏「更多」上方增加 something bite me 入口来展示反馈记录（用户 2026-12-31 确认，后续再考虑）。当前仍不做查询或导出界面，只提供 AI 可调用的导出工具 `bite_export`；该入口是未来可能的方向。
- 提醒文案在中文、英文之外各 locale 的措辞与 bundle 图标的具体美术：实现时按 locale 与自研 bundle 图标规范确定，不改变本稿的触发、频率与归属。
- 未来 `SCHEMA_VERSION` 大于 1 时的具体迁移 SQL，以及只读导出在旧库迁移前是否读取：由实现时的新版本决定；本稿只固定 v1 schema、版本检测、导出不迁移与迁移方向。

## 当前决定

用户最新决定：界面目前不需要，只提供 AI 可调用的导出工具。本设计作为 v4.5 设计稿锁定上述决定，等待派发实现；本稿明确不做查询或导出界面，由 `bite_export` 让 AI 把反馈记录导出给用户，提醒同步引导用户请 AI 导出。本次只提交设计文档与索引更新，不实施插件、不改产品代码、不安装、不推送。
