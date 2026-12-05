# session-search 索引落盘与后台建库：实测与改法（2026-12-05）

任务来源：super 会话报告 desktop profile 迁移成功但 `session_search` / `session_event_search` 超过 30 s 超时；`session_event_read` 正常。本文件回报真实测量、根因确认、改法切点与待确认项。本轮未改任何源码。

## 1. 实测

环境：Windows，Node v26.13.1，仓库 `D:\dqc\deepseek-harness-uitstalie-dev`（cli-desktop，HEAD `93507c4bda`）。真实组合：`new Context()` + `SessionStore` + `SessionProjectionRegistry` + `@deepseek-ai/dsh-session-persistence-jsonl` + `@deepseek-ai/dsh-session-query-sqlite`，读 `~/.dsh/sessions` 的副本（`tmp/measure/sessions`，robocopy 保持目录结构），测量脚本 `tmp/measure/reconcile-measure.mjs`（未入库）。

### 1.1 语料口径

| 口径 | 文件 | 字节 | 说明 |
|---|---:|---:|---|
| 目录全量 | 539 | 1,097,009,501（1.02 GiB） | 用户报的「538 文件 / 1.02 GB」 |
| persistence 实际读取 | 441 | 631,400,013（602 MiB） | 当前代 `session.v4.jsonl.zstd` |
| 被忽略 | 98 | 465,609,488 | `.bak-<ms>` 备份，后端 `scanLog` 不取 |

`persistence.list()`（441 个会话，含每文件首帧解压）288–342 ms。

### 1.2 冷建库 = 空索引上的第一次完整 reconcile

| 指标 | 值 |
|---|---:|
| 总耗时 | 390.1 s（6 min 30 s） |
| 读日志并构建文档 | ≈ 5 min（WAL 在启动后 5 min 11 s 才首次增长） |
| 写库（326,351 条 FTS 文档插入） | ≈ 1 min 20 s |
| 查询（宽查询 `session`） | ≈ 10 s |
| 索引文档 / 会话 | 326,351 / 441 |
| 落盘大小 | 547,737,600 B（522 MiB）；关闭后 WAL 0 |
| 峰值 RSS | 1,735,245,824 B（1.74 GB） |
| 警告 | 0 |

单会话冷读代价（最大的 5 个日志，含解压、JSON 解析、校验、文档构建）：

| 压缩大小 | 耗时 |
|---:|---:|
| 34.3 MB | 9.5 s |
| 30.8 MB | 14.4 s |
| 29.2 MB | 12.4 s |
| 26.1 MB | 8.6 s |
| 21.5 MB | 4.9 s |

### 1.3 重启后（同一落盘索引、新进程）

| 查询 | 首搜索 | 第二次搜索 | 峰值 RSS |
|---|---:|---:|---:|
| 窄查询（无命中） | 0.24 s | — | 92 MB |
| `session`（常见词，命中几乎全部文档） | 10.4–19.8 s | 9.6 s | 93 MB |
| 冷读会话数 | 0（会话/文档数与建库后一致） | 0 | — |

结论：落盘后重启的 reconcile 是 0.24 s 级；10 s 量级是宽查询本身的排序/摘要代价，与建库无关。

### 1.4 现状证据

- `.dsh/storages` 下没有 session-search 的 sqlite（只有 `superagent.sqlite` 与 storage-json 文件），与 `:memory:` 一致。
- 工具 `timeoutMs` 30 s（`packages/experimental/tool-session-query/src/index.ts:72`、`:84`），`exec.signal` 透传进 `searchSessions`；建库在 `_reconcile` 内同步完成，abort 发生在 observation 阶段，事务尚未开始，因此零落盘，下次进程再从零开始。

## 2. 根因

- 配置：`packages/experimental/session-search/cordis.patch.yml:11-12` 的隔离行 `optional-session-query-sqlite` 用 `path: ':memory:'`、`openAt: first-search`。
- 每次进程启动索引为空；第一次 `session_search` 在调用内同步跑完整 reconcile（本机 390 s），超过 30 s 被 abort。
- 无进度、无状态、不落盘：abort 后什么都不留，与用户观察一致。

## 3. 改法（按层，t1…t5）

### t1 配置切点：只改 bundle 自己的行

`packages/experimental/session-search/cordis.patch.yml`：

```yaml
- id: optional-session-query-sqlite
  name: '@deepseek-ai/dsh-session-query-sqlite'
  config:
    path: !!js dshHomePath('storages', 'session-search.sqlite')
    openAt: startup
    indexAt: startup
```

层序说明：

- 根组里的 `session-query-sqlite`（`packages/bundle/base/cordis.patch.yml:161`，web-app 同 id 重申 `openAt: never`）提供根 `ctx.sessionQuery`（精确读、标题、谱系），**不是**工具实际调用的实例。
- 工具注入的是本 bundle 隔离组（`isolate: sessionQuery: true`）里的 `optional-session-query-sqlite`，id 与根行不同。
- 补丁按层应用、后层覆盖前层；bundle patch 在 profile bundle 列表里排在 base/web-app 之后。所以在更早的层写 `optional-session-query-sqlite` 会因目标不存在被丢弃，改根行 `session-query-sqlite` 也命不中工具用的服务——**只有改 bundle 自己的文件才生效**。
- 基础层保持 `openAt: never`，搜索存储仍由可选 bundle 唯一提供，不新增第二个工具/服务所有者。
- 若把 t1 理解为 30 s 截断点：截断在工具 `timeoutMs`（同上 :72/:84），不是引擎自设。

### t2 引擎：启动后台建库，不绑搜索信号

`packages/session-query/session-query-sqlite/src/index.ts`：

- `openAt: startup` 打开库后，用**无 signal** 的后台 reconcile 建库（首次全量、之后增量），不再挂在任何 `searchSessions` 调用上。
- 状态机：`ready` / `building` / `failed`（附原因与索引路径），并记录 `已索引 / 总数`。
- `building` 期间 `searchSessions` / `searchEvents` **立即**返回 `SESSION_QUERY_INDEX_NOT_READY`（带进度），不排队等待、不超时、不返回空结果。
- `failed` 返回 `SESSION_QUERY_INDEX_FAILED`，消息点名原因与 `path`，并 `logger.error` 同一句（下次启动重试）。
- `ready` 后每次搜索走现有增量 reconcile（实测 0.24 s）。

### t3 分批（建议做）

当前单事务：observation 先读完全部 441 个会话（约 5 min）才 BEGIN，峰值 1.74 GB；中途退出/崩溃则全部回滚，下次重来。

改为按约 50 个会话一批、逐批事务提交：

- 进程退出/崩溃后已提交批次保留，重启只补剩余 → 首次升级的 6.5 min 不再是「一次不连贯的重来」。
- 峰值内存有界（语料线性增长时不会涨到 OOM）。
- 稳定性窗口从「整库 5 min」缩到「批级」，批间重列一次 revision 做覆盖检查；批间让出事件循环。

新增 Config `indexAt?: 'first-search' | 'startup'`（默认 `first-search`，保持现有语义与现有测试；bundle 设 `startup`）。`openAt` 仍只管打开时机。

### t4 服务定义与工具

- `packages/session-query/session-query/src/`（服务定义）：新增 `searchIndexStatus(): SessionSearchIndexStatus` 与类型（`ready` 含 path/会话数；`building` 含 phase/已索引/总数；`failed` 含 path/原因；`disabled`）。`searchAvailability()` 语义不变：部署是否支持搜索，不因在建而为 false。
- `packages/experimental/tool-session-query/src/operations.ts` + `presentation.ts`：搜索前读状态；`building` → 返回显式文本「索引未就绪：已索引 X/Y（P%），请稍后重试」，不阻塞、不空结果；`failed` → 文本点名原因与索引路径。30 s 超时保持不动（只兜底查询）。
- 可选（待定）：`packages/api/session-controller/src/list.ts` 把 `SESSION_QUERY_INDEX_NOT_READY` 映射为 `session/capability-unavailable`（附进度原因），让 Web 侧也看到状态而不是 internal error。

### t5 测试与文档

测试（`packages/session-query/session-query-sqlite/tests/`、`packages/experimental/tool-session-query/tests/`）：

1. 重启不重复全量：同一 path 建库后 dispose，重开新进程/新 Context，断言 `persistence.open` 调用 0 次、状态 ready、搜索可用（扩展现有 `reconciles a reopened derived index` 用例）。
2. 未就绪显式返回：读日志挂起时状态为 building，`searchSessions` 立即以 `SESSION_QUERY_INDEX_NOT_READY` 拒绝并带 `已索引/总数`；工具层断言文本含进度而非空结果。
3. 建库失败：persistence 列目录/打开失败时状态 failed，错误与状态都含原因和 `path`；工具文本点名两者。
4. 分批续建：第一批提交后中止，重启只对剩余会话发生冷读。

文档/门禁：`packages/experimental/session-search/README.md`、`packages/session-query/session-query-sqlite/README.md`、`packages/experimental/tool-session-query/README.md`、`docs/config-catalog.md`（生成）、升级指南。模型可见文本变化需要快照；本机按用户要求在 Windows 不跑快照通道，交 CI 录制。

## 4. 登记

改动全部落在上游包（非 `vendor/`）：`packages/experimental/session-search/cordis.patch.yml`、`packages/session-query/session-query/src/*`、`packages/session-query/session-query-sqlite/src/*`、`packages/experimental/tool-session-query/src/*`，以及对应测试与 README。按 `goal/AGENTS.md` 走原生改动登记：`uitstalie-` 标记 + 新 DH issue 逐处列文件/行/原因 + `goal/native-change-inventory.md`。`vendor/README.md` 的 P 列表只覆盖 `vendor/`，不适用于这些包；若「P 类」另有所指，请指定落点。

## 5. 待确认

1. t3 分批是否做（建议做：崩溃可续建 + 内存上界）。
2. 登记台账是否按上面第 4 节执行。
3. Web 侧 building 期是否映射为 capability-unavailable（第 t4 节可选项）。

## 6. 实施与验收（2026-12-05 续，P22–P26）

本节记录把 §3 的改法落地后的状态；§1–§5 是同一天上一轮的测量记录，保持原样。改动只落在上游包（非 `vendor/`），逐处登记见 `goal/native-change-inventory.md` 的「P 类补丁：上游包」表。

### 6.1 落地内容

| 层 | 文件 | 变化 |
|---|---|---|
| t1 配置 | `packages/experimental/session-search/cordis.patch.yml:11-15` | 隔离行改 `dshHomePath('cache', 'session-search.sqlite')`（§6.6 决定，初版曾用 `storages`）+ `openAt: startup` + `indexAt: startup` |
| t2 引擎 | `packages/session-query/session-query-sqlite/src/index.ts` | 新增 `indexAt`；`startup` 时后台对账（无调用方信号）；`building` 期间 `searchSessions`/`searchEvents` 立即以 `SESSION_QUERY_INDEX_NOT_READY` 拒绝；`failed` 以 `SESSION_QUERY_INDEX_FAILED` 返回并 `logger.error` 原因与路径；`searchIndexStatus()` 报告 ready/building/failed/disabled；关闭时中止构建并按批保留进度 |
| t3 分批 | 同上 | 逐会话事务提交（`SESSION_INDEX_BATCH_SESSIONS = 1`），每批一个世代，批间 `yieldToEventLoop()`；会话在批间按修订重列覆盖检查 |
| t4 服务与工具 | `packages/session-query/session-query/src/{types,index,config}.ts`、`packages/experimental/tool-session-query/src/{operations,presentation,service-boundary}.ts` | `SessionSearchIndexStatus` / `searchIndexStatus()` / `SESSION_QUERY_INDEX_NOT_READY`；工具搜索前读状态，`building` 返回「已索引 X/Y（P%），阶段，索引路径」文本，`failed` 返回原因与路径；30 s 超时保持不动，只兜底查询 |

### 6.2 实测（新代码，同一语料副本）

本节记录索引位于 `storages/` 时的数字；§6.6 把路径改到 `cache/` 后复测结果一致（冷建库 263 s、重启对账 0.53 s）。

语料 `tmp/measure/sessions` 副本（441 个 `session.v4.jsonl.zstd`，631,400,013 B），测量脚本 `tmp/measure/e2e-index.mjs`（未入库），索引 `tmp/measure/e2e-stream.db`，Node v26.13.1 / Windows。

| 阶段 | 结果 |
|---|---|
| 冷建库（后台，无调用方信号） | 284.9 s / 269.2 s（两次），326,351 条文档 / 441 会话 |
| 建库期间搜索 | `SESSION_QUERY_INDEX_NOT_READY`，0–1 ms 返回，带阶段/进度/索引路径 |
| 建库后宽查询（`session`） | 首搜 10.1 s / 7.9 s，第二次搜索 7.6 s / 7.3 s |
| 窄查询（无命中） | 0.10–0.12 s |
| 落盘 | 547,737,600 B；关闭后 WAL 0 |
| 峰值 RSS | 1.28–1.30 GB（旧单事务建库 1.74 GB） |
| 重启（同一落盘索引、新进程） | 对账 0.52 s，冷读会话 0，状态 ready，峰值 RSS 197 MB |

结论：30 s 超时不再覆盖建库——建库不在任何 `session_search` 调用里，建库期搜索立即返回显式未就绪；落盘后重启只做增量对账。

### 6.3 与 §3 的差异

- t3 的批大小取 1 个会话，不是 §3 建议的 50：一次事务只覆盖一个存储日志，峰值内存上界由最大日志而非整库决定（实测 1.74 GB → 1.28 GB），中断后从最后一个已提交会话续建；代价是首个 441 次提交的建库总时长 269–285 s。
- `indexAt` 默认 `first-search`，`openAt` 语义不变；bundle 设 `startup`，所以既有部署只改 bundle 自己的行就生效，不动 profile bundle 列表。
- t4 的可选项（Web 侧把 building 映射为 `session/capability-unavailable`）未做。

### 6.4 已知小问题

- 建库最初约 0.3 s（列出存储会话之前）`totalSessions` 仍为 0，进度文本显示 `0 of 0 sessions (0%)`；阶段字段已标明 `reading`，但计数在这一瞬还不可知。若要更准确，需要先给出「正在列出」的独立状态。

### 6.5 待补

- **dsh-jira 台账未建单**：本 checkout 不含台账，标记里的 mission_id 暂用 `P22`–`P28`；台账可用后补建 DH issue 并把 key 回填到标记与 inventory。
- **快照**：工具文本与状态文本对模型可见，需要 keyless 快照；按 `goal/AGENTS.md` 本机不跑快照通道，交 CI 录制。
- **门禁连带的原生小改**（P27/P28，均为让 P22 的改动可验证）：`scripts/optional-bundles.spec.ts` 与 `packages/preset/agent-preset/tests/optional-tool-bundles.spec.ts` 跟上新配置（期望行、`!!js` 标签、`ships all five lightweight bundles` 的默认选择断言——该断言在 P22 之前就已红）；`scripts/gen-cordis-catalog.ts` 登记 `SessionSearchIndexStatus` 的文档归属，并重生成 `docs/subsystems/session-query.*` 与 `packages/extensions/cordis-host-runner/src/api-catalog.ts`。

### 6.6 索引位置：storages → cache（2026-12-05 决定）

- 决定：派生索引放 `cache/session-search.sqlite`，不再放 `storages/`。
- 理由：索引可由会话日志重建（后台一次建库约 4.4 min），而快照是唯一的数据兜底；home-backup 默认复制 `sessions` 与 `storages`（`packages/uitstalie/home-backup/src/api.ts:35`），索引留在 `storages/` 会让每份快照多 522 MiB，retain 24 约 12.2 GiB，而 C 盘只剩 20.7 GB。
- 实测（同一语料副本，cache 路径）：冷建库 263.2 s（4 min 23 s，后台，无调用方信号），峰值 RSS 1.12 GB，未就绪搜索 0 ms 返回；ready 后宽查询 8.3 s / 8.2 s，窄查询 0.12 s；重启对账 0.53 s、零会话冷读、RSS 184 MB、索引复用 441 会话 / 326,351 文档；索引 547,737,600 B（522 MiB），关闭后 WAL 0。
- 快照体积增量：`cache/` 不在 home-backup 默认选择里，快照相对「没有索引」时增量为 0；代价是删掉 `cache/` 或换机后要重建一次（约 4.4 min 后台）。
- 旧测量索引（`tmp/measure/e2e-cold.db`、`e2e-stream.db`、`search-cold.db`）已删除，新测量只用 `tmp/measure/cache-home/`。

### 6.7 建库稳定性缺陷与修复（2026-12-05，第二轮）

- 现象：用户装 1.7 后 `session_search` 两次都报 `session-search persistence observation did not stabilize after one retry`；索引 270 MB、`persisted_sessions 259`、docs 108,747、generation 320，状态粘性 `failed`。
- 复现：隔离 HOME 副本（拷 `~/.dsh/sessions` 与 `storages`，共 201 个真实会话，235 MB），驱动 = `Context + SessionStore + SessionProjectionRegistry + session-persistence-jsonl + session-query-sqlite(first-search)`，同时让一条会话每 150 ms 追加。修前 29 s 失败：`SESSION_QUERY_PERSISTENCE_FAILED`。
- 根因：两处漂移叠加。(1) 本进程持有的会话在 `ctx.sessions` 里，它的日志随每次追加增长，`list()` 修订（dev:ino:size:mtime:ctime）永不静止；(2) 历史格式产物的修订额外携带整个存储语料的 SHA-256 指纹（`session-persistence-jsonl` 的 `corpusDigest`，README 明示「相似无关的改动也会保守地让历史修订失效」），所以任何一次追加都会让 60 个已迁移会话的修订一起移动。原实现要求两次列出的「id → 修订」完全一致、且只给 2 次机会，于是必然失败。
- 修法（根因，不放宽不变量）：对账的稳定不变量改成「这一轮读到的会话内容没有在读取期间被改掉」。本进程持有（`ctx.sessions`）的会话排除出存储语料比较，由实时事务从内存索引；历史格式产物按 `sizeBytes` 比较（索引只需要产物自身内容，字节大小随内容增长）；比较用同一套内容令牌，索引行里存的也是它。外部写者持续变化时仍有界失败（4 轮，`SESSION_QUERY_PERSISTENCE_FAILED`），不静默接受过期内容。
- 修后实测（同一驱动、同一副本）：冷建库 22 s 成功，265 条索引；就绪后再起搜索 138 ms，不重读历史会话（此前每次追加都会让 60 个历史会话被判为已变更）。
- 测试：`packages/session-query/session-query-sqlite/tests/sqlite.spec.ts` 新增两条——「本进程自己的会话持续追加时仍能建成」「历史产物只移动语料指纹时不重读、字节变化时重读」；原「持续变化即失败」的用例改为按 4 轮（8 次 listing）断言。
- 文档：`docs/design/v4/08-存储分层与决策生命周期.md` §8.7 增补稳定性契约；包 README（en/zh）更新对账与错误码说明。
