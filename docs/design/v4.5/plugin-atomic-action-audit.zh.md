# 插件原子动作审查报告

[English](plugin-atomic-action-audit.md) | 中文

状态：审查完成｜2026-12-24｜审查基线：八个自研 bundle 外置完成、工作区存储拆分完成、common-view 移除后的仓库状态。本轮只读源码、配置、清单与文档，未运行测试或应用，未改任何产品代码、配置、依赖、profile、安装版或运行中进程；下列发现是审查结论，不视为已批准或已修复。

> 后续决定标注（2026-12-24，用户决定并已实施）：删除能力列表与通用能力门，`dafeiyu` 只提供通用贡献接口，各功能主开关走所属插件自己的逻辑、页面或配置，并新增只读 doctor 双入口（见 [通用贡献组织者与只读 doctor 诊断](contribution-organizer-and-doctor.zh.md)）。本报告中的历史证据与其余发现保持原样；**P1 第一条已撤回并被新决策取代**；任何涉及能力列表、能力门、组织者开关、`enabledByDefault` 或 `capabilities.<id>.enabled` 的后续改进方向均不再适用。其余审计发现保持待处理，不因本决定视为已修复。

> fwk-core 修复标注（2026-12-24，提交 `fix(fwk-core): enforce conditional store writes and write boundaries`）：**fwk-core 存储写默认条件写，无条件覆盖不是受支持路径。** P1 第 2 条（条件创建/替换/删除、规则与技能命名空间校验与查重收进领域原子、写入边界对通用文件工具和原始 `ctx.fs` 生效）与 P1 第 3 条（`workspaceRegistry` 故障显式失败、`refresh`/`dryRun` 在写入前校验模型完整性）已修复并验证。验证命令与结果：`pnpm exec vitest run packages/uitstalie/store-atom/tests`（7 文件、79 测试通过）、`pnpm exec vitest run packages/uitstalie/tool-dsh-store/tests`（6 文件、38 测试通过，含通用 write/edit/apply_patch/str_replace_editor 与原始 `ctx.fs` 边界拦截、注册表故障、模型不完整零写入）、memory 119 测试通过、personality 135 测试通过、workspace-tools 608 通过（1 skipped）、`pnpm run typecheck`（5 项 gate 通过）、`pnpm run build`（12 项 gate 通过）、改动范围 oxlint（0 warnings / 0 errors）。相关行与 P1 第 2、3 条下方已标注；其他审计发现保持原状态，P2（结构化技能作者、`workspace_index` 服务化、多文件完整事务回滚等）未实施。

> home-backup 修复标注（2026-12-24，提交 `fix(home-backup): guard destinations and add verified restore`）：P1 第 6 条（所有公开原子与挂载强制目标目录在 `$DSH_HOME` 外且既不等于也不包含它，规范化经最近存在祖先 `realpath` 以拒绝符号链接/junction/盘符/大小写/`..` 别名；保留清理、公开 prune 与宿主卸载清理共用同一归属判定/扫描）与 P1 第 7 条（包根公开快照/列表/校验/恢复计划/执行与立即备份原子、`home_backup` agent 工具、格式 2 逐文件完整性与目录清单、有效/旧格式未验证/异属/损坏状态、只读确定性计划、重验快照与目标、活跃主目录拒绝与离线入口、覆盖前回滚副本、条件写、失败回滚与回滚失败显式保留目录、凭据仅显式选择且不泄露内容）已修复并验证。验证结果：`pnpm exec vitest run packages/uitstalie/home-backup/tests packages/boot/plugin-manager/tests/external-cleanup.spec.ts packages/boot/plugin-manager/tests/home-backup-shared.spec.ts`（10 文件、55 测试通过）、`pnpm run typecheck`（5 项 gate 通过）、`pnpm run build`（12 项 gate 通过）、改动范围 oxlint（0 warnings / 0 errors）、文档配对（2 对一致）、写作检查（0 errors）。已知限制：占用证明基于挂载 home-backup 的实例租约与离线锁，不挂载本插件的 profile 不持租约；恢复使用目标 home 自身的记录，异属主目录快照拒绝；旧格式只能用于归属清理与列表而不可校验恢复；源树链接被显式拒绝；离线入口为独立 Node 进程调用的库函数，未添加包 bin/CLI；未做增量快照与加密。

## 结论摘要

本轮覆盖 v4.5 的八个自研 bundle（models、fwk-core、token-calculator、home-backup、memory、personality、writing-lint、workspace）、其 19 个内部包，以及拆分出的内置 workspace-storage 组件。共核对 53 个 agent 工具名、4 个斜杠命令、9 个 Remote 方法与多个自研界面及生命周期动作。多数单次调用已由代码直接完成，但两个规则仍有明显缺口；规则二的主要问题在于原子能力只存在于浏览器 store、包内私有函数或未导出的模块中，缺少宿主级可复用服务与可选的组合快捷层。

规则一最明显的缺口（按优先级）：fwk-core 的能力开关只等门值不等运行态、规则与技能创建是非原子的“先查后写”且命名空间校验不是强制写入边界、workspace_index 把注册表读取异常吞成空表后仍写全局索引；workspace 的意图确认只记录调用方自述、细粒度投影缺必填参数；home-backup 的恢复、手工备份、列表与校验没有代码入口，保留清理按前缀删除且运行期不校验目标归属；models 的路由/凭据管理只在浏览器 store，agent 无工具可用只能手改配置；personality 的分析结果 ID 不能直接交给应用工具且角色卡导入只完成纯库前半段；memory 的核心工具满足规则一，但迁移绕过共享原子；token-calculator 的计数由代码完成，但完整提示词的序列化、分项与求和仍由 agent 自行组合；writing-lint 的机检由代码一次完成，但只接受磁盘文件，`prompt_only` 文本未送达模型。

规则二最明显的缺口：models 的提供商默认值、路由物化与多步写入只在 ui-models-dev 的浏览器包内；fwk-core 的开关等待与两行设置聚合只在浏览器；home-backup 与 writing-lint 的原子全部是包内私有/未导出函数，没有服务、命令、RPC 或工具壳；memory 的全局存储函数未成为稳定服务；personality 的候选 ID 与应用协议断开、角色卡导入缺少序列化/受守卫保存/刷新链；token-calculator 的计数原子可从包根导入但 agent 只能调用单文本粗粒度工具；workspace 的存储层已正确下沉，业务层多数仍是工具内编排，缺少“建任务→派发→状态推进”“请求产物→通知持有方→授权”“写入记录→刷新投影”等可选组合。

## 审查标准与限制

判定以两层规则原文为准，原文与来源保留在[插件原子动作审查](plugin-atomic-action-review.zh.md)。规则一逐动作检查完全确定或原子的步骤是否由代码直接完成，agent 只提供业务语义、选择或判断；如果仍需 agent 自行拼装结构化数据、选择文件路径序列、维护顺序或校验结果，则判部分满足或不满足。“工具是代码实现的”不自动算满足。规则二只针对存在多步编排的复杂动作：检查下层原子是否已有代码实现、是否可被多个壳复用、上层是否只提供可选快捷组合且仍允许 agent 单独调用原子；单一原子动作或纯展示在规则二下标不适用。状态“满足/部分满足/不满足/不适用”针对具体动作；需运行验证或产品决策的事项标“待验证”或列入文末。下方文件路径均相对仓库根，行号以审查基线为准；没有统计调用次数、性能或用户影响。

## 跨包总览

| bundle（内部包） | 规则一摘要 | 规则二摘要 |
|---|---|---|
| models（models-dev、llm-plus、ui-models-dev） | 页面路径由代码完成，但 agent 无路由/凭据管理入口；extraParams 的 headers 与 pi-ai 注入未闭环 | 领域默认值与路由物化只在浏览器 store；缺宿主共享原子与可调用的刷新入口 |
| fwk-core（dafeiyu、ui-dafeiyu、system-environment、store-atom、tool-dsh-store、ui-tool-dsh-store、agent-instructions-plus） | 规则、技能、索引、规则浏览大多由代码；条件创建、命名空间校验/查重与写入边界、注册表异常回退已修复并验证（`fix(fwk-core): enforce conditional store writes and write boundaries`）；开关等待已随能力门撤回 | `dshStore` 原语与只读 RPC 可跨工具复用；技能文档生成、索引刷新服务化与两行设置聚合仍属 P2 |
| token-calculator（token-calculator） | 单文本计数与 `/tokens` 由代码完成；结构化提示词拼接/分段求和留给 agent | `countTokens` 等原子从包根导出并由工具、命令共用；缺批量/分项原子与可单独调用的 agent 入口 |
| home-backup（home-backup） | 定时/手工快照、列表校验、恢复计划与执行、归属清理均已由代码完成并验证（`fix(home-backup): guard destinations and add verified restore`）；占用证明限于挂载本插件的进程租约 | 包根公开 `snapshot/backupNow/list/verify/restore` 原子与共享判定；提供 `home_backup` agent 工具与离线 `executeOfflineRestore` 入口，底层原子保持单独可调用 |
| memory（memory、ui-memory） | 三工具与 `/memory` 的读取/归档/校验/版本重试由代码完成；迁移绕过共享原子；配置表单不改活行为 | 全局存储函数可包根导入但未成为服务/RPC；工具与命令复用同一原子 |
| personality（personality、ui-personality、persona-card） | 写作规则 CRUD 与风格保存由代码；分析候选需模型重填、确认不可验证、角色卡导入未接入口 | 写作规则纯原子被工具/Remote/界面复用；候选 ID 断链、导入链缺原子与组合、输出风格仅人有壳 |
| writing-lint（tool-writing-lint） | 一次 `writing_lint` 内机检全由代码；只收磁盘文件；`prompt_only` 与“交付前必跑”未送达/未强制 | 源码内有抽取/规则读取/检查分层，但包根只导出插件与类型；agent 只有整体入口 |
| workspace（workspace-tools；及内置 workspace-storage） | 消息、产物、任务状态机与存储路由由代码；确认链、记录同步、投影参数与部分派发链接有缺口 | 存储层原子下沉内置包；业务层保留细粒度与复合工具，但缺跨步骤组合且两个投影漏必填参数 |

## 按插件包审查

### models

内部包为 `models-dev`、`llm-plus`、`ui-models-dev`。本 bundle 没有 agent 工具、CLI 或斜杠命令，也没有自定义 HTTP 路由；`models-dev` 只暴露两个只读 Remote 方法，写动作全部集中在目录页的浏览器 store。页面内校验、默认值与提交由代码完成，但同一领域能力没有宿主服务或 agent 入口；`llm-plus` 与页面的模型投影各写一套。

| 动作/入口 | 类型 | 实现形态（入口→实现） | 规则一判定与证据 | 规则二判定与证据 | 缺口与改进方向（优先级） |
|---|---|---|---|---|---|
| `modelsDev` 启动抓取、缓存、默认值与 `refresh()` | 生命周期/只读转换 | 构造即 `load`；TTL/失败回退、原子写缓存、`refresh()` 与 dispose 中止：`packages/uitstalie/models-dev/src/api.ts:185,368-377,400-418,440-494` | 满足：决策、回退、写盘、清理全代码完成 | 不适用：单一生命周期原子；`fetchSource`/`readCache` 私有，`refresh()` 无用户/agent 入口 | P2 暴露可调用刷新原子与共享纯函数导出 |
| Remote `listCatalogProviders`/`listCatalogModels` | RPC 只读查询 | `models-dev/src/api.ts:223-261`；`ui-models-dev/src/client/store.ts:116,252` 调用 | 满足：等待就绪、排序、摘要投影由代码 | 不适用：只读原子，`./remote` 可被其他客户端复用 | P2 列表失败被当 `[]`（`store.ts:254-255`），应显式错误态 |
| `llm-plus` 目录源注册与模型投影 | 服务注册/转换 | `packages/uitstalie/llm-plus/src/api.ts:127-156` 注册并在就绪/更新时替换；投影 `:57-106` | 满足：注册、回滚、字段映射由代码 | 部分满足：复用官方 `piAiCatalogs.register/replace`；投影丢弃部分目录字段，UI 另写投影 `ui-models-dev/src/client/draft.ts:152-162` | P2 抽共享模型投影原子供两壳复用 |
| `deepseek-extra-params` 额外请求参数注入 | 生命周期/请求钩子 | `models-dev/src/deepseek-extra-params.ts:44-62` 注册 body 字段 provider；headers 只存不注入（`:13-14`） | 部分满足：body 注入由代码；但 `models/cordis.patch.yml:4-10` 未挂该插件，headers 无实现 | 部分满足：仅 `deepseek-official` 路由，pi-ai 不消费；与页面写入的路由 headers/body 是两处配置，无共享写入原子 | P1 统一来源并补全/移除无效配置 |
| 目录页加载、筛选、重试与轮询 | 界面只读展示 | `ui-models-dev/src/client/store.ts:106-141,151-207`；`index.ts:93-102` | 满足：只读查询由代码，agent 不参与 | 不适用：只读界面 | P2 轮询只重读摘要，不触发宿主刷新 |
| 勾选提供商生成默认草稿 | 界面动作 | `ProviderCard.tsx:39-44`；`store.ts:224-229`；`draft.ts:55-62,78-91` | 满足：协议、baseURL、routeId、环境变量默认由代码 | 部分满足：原子只在浏览器包内；其他壳与 agent 不可调用，agent 只能手写 `llm-pi-ai.providers` | P1 下沉宿主原子并暴露工具/RPC |
| 草稿编辑、校验与模型子集 | 表单/校验 | `DraftForm.tsx:70-106`、`fields.tsx:106-160`、`store.ts:236-241,247-278`、`draft.ts:142-164` | 满足：校验与物化由代码 | 部分满足：仅 client 内；空 `modelIds` 省略 `models` 会退化为跟随全目录（`draft.ts:152`） | P2 明确空子集语义，加载失败不降级为全量 |
| “添加 N 个提供商”提交 | 复杂组合/多步写入 | `ModelsDevSection.tsx:121-131` → `store.ts:397-461`：校验→物化→`settings.mutate('llm-pi-ai', set)`→逐个 `credentials.set`→清草稿 | 满足（仅页面路径）：用户只做选择与输入，组合全由代码 | 部分满足：页面 store 内有快捷组合，官方 `settings.mutate`/`credentials.set` 可跨壳；没有宿主组合 API 或 agent 写入口 | P1 抽宿主应用服务并保留原子；风险：`expectedRevision` 恒为 `undefined`（`:434-436`）、设置写入后凭据失败不回滚（`:436-450`）、routeId 空回退 provider id（`:425`） |
| “我的路由”编辑、保存与删除 | 界面编辑 | `MyRoutes.tsx:33-63,88-100`；`store.ts:319-390`；`route-edit.ts:43-90` | 满足（保存路径）：编辑、合并、删除由代码；编辑面不含 `apiKey` | 部分满足：组合只在页面；非编辑字段回填不共享；删除是单原子 `mutate unset` | P2 迁宿主服务、补凭据编辑与修订号；P3 加删除确认 |
| Plugins 标准页与清理声明 | 宿主通用壳/声明 | `models/cordis.patch.yml:4-10`；`models/package.json:22-36` 声明清理 `cache/models-dev.json` | 满足：装载由 Loader 执行 | 不适用：声明非动作 | 无 |

### fwk-core

内部包为 `dafeiyu`、`ui-dafeiyu`、`system-environment`、`store-atom`、`tool-dsh-store`、`ui-tool-dsh-store`、`agent-instructions-plus`。本 bundle 注册 3 个 agent 工具、1 个只读能力 Remote 与 2 个只读规则浏览 Remote，写界面集中在能力列表与 `.dsh` 配置。规则与技能的常规路径由代码校验落盘，但“开关到运行态”“仅在不存在时创建”“注册表故障不是空表”“两行设置作为一次保存”等确定性步骤仍在调用方或未完成。

| 动作/入口 | 类型 | 实现形态（入口→实现） | 规则一判定与证据 | 规则二判定与证据 | 缺口与改进方向（优先级） |
|---|---|---|---|---|---|
| FWK core 装载与七包注册 | 生命周期 | `packages/uitstalie/fwk-core/cordis.patch.yml:3-17`；`src/index.ts:1-7` | 满足：声明式注册无 agent 步骤 | 不适用：打包非动作 | 无 |
| `dafeiyu` 注册、激活、turn 分发、卸载 | 生命周期 | `packages/uitstalie/dafeiyu/src/api.ts:144-153,168-183,268-355,471-516,555-578,733-792` | 满足：创建、接线、撤销、失败隔离由代码 | 不适用：基础设施控制流；`register/create/dispose` 已可复用 | 无 |
| 能力列表 `remote.dafeiyu.status`（历史基线；2026-12-24 已随能力列表删除） | RPC 只读列表 | `dafeiyu/src/remote.ts:50-53` → `api.ts:191-203`；`ui-dafeiyu/src/client/store.ts:117-133` | 满足：只读快照由代码计算 | 不适用：简单只读查询 | 无；能力列表已删除 |
| 提供方启用/停用开关（历史基线；2026-12-24 能力门与开关已删除，该改进方向不再适用） | 界面→配置写入与等待 | `ui-dafeiyu/src/client/store.ts:144-177` → `configForms.mutate` → `dafeiyu/src/api.ts:733-747` | 部分满足：持久化、重载由代码；但 `settle` 只比 `entry.enabled===enabled`（`store.ts:166-177`），不等运行态也不观察之后失败 | 部分满足：写配置+轮询只在浏览器 store，无宿主/CLI/agent 的 `setEnabled` 原子 | ~~P1 宿主提供可等待终态与错误的原子，界面等终态~~ 已撤回，不再适用；主开关归各插件自身 |
| 打开提供方插件页按钮（历史基线；2026-12-24 已随能力列表删除） | 纯导航 | `ui-dafeiyu/src/client/CapabilitiesSection.tsx:89-99`；`provider-navigation.ts:12-35` | 不适用：纯展示导航，无业务组合 | 不适用 | 无；能力列表已删除 |
| `manage_rules` list/read | agent 工具只读 | `packages/uitstalie/tool-dsh-store/src/rules.ts:133-219`（list `166-168`→`58-73`；read `176-183`） | 满足：扫描、去重、查询、渲染由代码 | 不适用：简单只读原子 | 无 |
| `manage_rules` write/delete | agent 工具写入 | `rules.ts:184-216` → `store-atom/src/service.ts` 的 `createRule`/`replaceRule`/`deleteRule`：校验→查重→领域串行化→`createIfAbsent` / `replaceIfVersion(expected)` / `deleteFile(expected)` | **已修复／已验证（`fix(fwk-core): enforce conditional store writes and write boundaries`）**：规则写入经领域原子完成校验、查重与条件持久化；通用 `write`/`edit`/`apply_patch`/`str_replace_editor` 及原始 `ctx.fs` 变更被写入边界拒绝并指向 `manage_rules`；测试见 `store-atom/tests/service.spec.ts`、`tool-dsh-store/tests/boundary.spec.ts` | **已修复／已验证（`fix(fwk-core): enforce conditional store writes and write boundaries`）**：`createIfAbsent`、`replaceIfVersion(expected)`、`deleteFile(expected)` 与 `createStoreFile`/`writeFile`/`deleteStoreFile` 原语可复用；无条件覆盖路径已移除 | P1 已修复（`fix(fwk-core): enforce conditional store writes and write boundaries`） |
| `manage_skills` list/read | agent 工具只读 | `tool-dsh-store/src/skills.ts:135-216`（list `168-170`；read `173-179`） | 满足：遍历、查询、渲染由代码 | 不适用：简单只读原子 | 无 |
| `manage_skills` write/delete | agent 工具写入 | `skills.ts:181-212` → `store-atom/src/service.ts` 的 `createSkill`/`replaceSkill`/`deleteSkill`；`store-atom/src/namespaces.ts` 校验 YAML、name、description、路径与名称一致 | **P1 部分已修复／已验证（`fix(fwk-core): enforce conditional store writes and write boundaries`）**：命名空间/frontmatter/路径名称校验、重复技能名查重、按根串行化与条件创建/替换/删除已收进领域原子，通用工具与原始 `ctx.fs` 无法绕过；**仍保留** agent 手写整篇 YAML | **已修复（P1#2，`fix(fwk-core): enforce conditional store writes and write boundaries`）** 原始文件读写原子已有；**未实施**由字段生成规范技能文档/路径（P2） | P2 结构化创建更新（保留 raw 写入） |
| `workspace_index` status/check | agent 工具只读 | `tool-dsh-store/src/index-tool.ts:133-263` → `workspace-index.ts:1299-1378` | 满足：扫描、解析、问题收集由代码（status/check 实际同算，`index-tool.ts:1349-1352`） | 不适用：只读查询 | P3 明确 status/check 契约差异 |
| `workspace_index` refresh | agent 工具多文件写入 | `index-tool.ts:240-260` → `workspace-index.ts:941-973` | **已修复／已验证（`fix(fwk-core): enforce conditional store writes and write boundaries`，P1#3）**：仅 `workspaceRegistry` 未挂载视为空表，存在而 `list()` 抛错时 `status`/`check`/`refresh`/`dryRun` 以 `WORKSPACE_INDEX_REGISTRY_FAILED` 显式失败；模型不完整或必需扫描失败在任何索引/结构/AGENTS 标记写入前以 `WORKSPACE_INDEX_MODEL_INCOMPLETE` 中止；逐文件写仍用 `createIfAbsent`/`replaceIfVersion`，冲突显式失败 | 部分满足：refresh 是可带 `scope/dryRun/maxEntries` 的快捷路径；**未实施**宿主服务化（P2），单文件写原子已有，多文件完整事务回滚仍未实现 | P1 已修复（`fix(fwk-core): enforce conditional store writes and write boundaries`）；P2 宿主服务化与部分失败协议保持待处理 |
| `.dsh` 设置保存/放弃与两行保存 | 表单→配置写入 | `ui-tool-dsh-store/src/client/settings.ts:85-106,109-152`；`DshStoreSection.tsx:175-222` → 共享 configForms mutate | 部分满足：每行由官方代码串行、修订栅栏、校验、落盘、回滚；两行用 `Promise.all` 两个事务（`settings.ts:117-146`），一成一败留部分成功且失败行不明 | 部分满足：官方每行 `mutate` 可复用；跨两行聚合只在 UI 控制器 | P2 逐行结构化结果或宿主聚合事务 |
| 规则浏览 Remote 与侧栏/页内入口 | RPC 只读列表与界面 | `tool-dsh-store/src/remote.ts:119-152`；`ui-tool-dsh-store/src/client/index.ts:83-109`；`RulesButton.tsx:59-72,112-136` | 满足：工作区校验、扫描、路径校验、读全文由代码；两入口复用同一只读 API | 不适用：只读原子 | 无 |
| `agent-instructions-plus` 注入、`system-environment` 与 `store-atom` 原语 | 生命周期/内部 API | `agent-instructions-plus/src/api.ts:70-80,154-195`；`system-environment/src/api.ts:111-177`；`store-atom/src/service.ts` | 满足：扫描、渲染、去重、注入与单次读写均代码完成 | **已修复／已验证（`fix(fwk-core): enforce conditional store writes and write boundaries`，P1#2）**：`dshStore` 原语补齐 `createIfAbsent`、必填 `expected` 的 `replaceIfVersion`、带观察版本的 `deleteFile`；`writeObserved` 省略版本只做缺失时创建，不存在无条件覆盖；`boundary.ts` 对通用工具、intent 槽与原始 `ctx.fs` 变更强制保留命名空间边界；测试见 `store-atom/tests/service.spec.ts`（79 通过）与 `tool-dsh-store/tests/boundary.spec.ts`（3 通过） | P1 已修复（`fix(fwk-core): enforce conditional store writes and write boundaries`） |

### token-calculator

bundle 与内部包均为 `token-calculator`。本 bundle 注册 1 个 agent 工具 `count_tokens` 与 1 个斜杠命令 `/tokens`，无自定义 UI、HTTP 或 Remote。单文本计数链路由代码完成，分词器纯函数从包根导出；缺口在更长的提示词预算需要 agent 自己决定并拼装消息、工具定义与模板后分段计数、求和。

| 动作/入口 | 类型 | 实现形态（入口→实现） | 规则一判定与证据 | 规则二判定与证据 | 缺口与改进方向（优先级） |
|---|---|---|---|---|---|
| `count_tokens` | agent 工具只读 | `packages/uitstalie/token-calculator/src/tool.ts:24-69`；`api.ts:45-57` 注册 | 满足（单文本）：agent 只给 `text`、`addSpecialTokens`；参数校验、字节上限、计数、渲染由代码 | 满足（作为原子计数壳）：直接调用 `countTokens`（`tokenizer.ts:210-216`；`api.ts:36-39` 从包根导出）；但只接受单段原始文本，完整提示词的消息/模板/schema 序列化与分段求和仍由 agent 组合 | P2 补结构化序列化与分项/汇总原子，保留单文本工具供自组合 |
| `/tokens [--bos] <text>` | 斜杠命令 | `token-calculator/src/commands.ts:23-61`；`api.ts:60-62` 注册 | 满足：`--bos` 解析、上限、计数、一行格式化全由代码 | 部分满足：与工具共用 `countTokens`，但上限检查与格式化各写一份（`commands.ts:10,49-60` 对比 `tool.ts:54-57,61-66`），文案已分叉 | P3 把上限/格式化下沉共享原子 |
| `countTokens`/`encodeTokens`/`loadTokenizer` 库 API 与分词器加载 | 内部 API/生命周期 | `token-calculator/src/tokenizer.ts:79-107,178-216`；`api.ts:36-39`；`tool.ts` 与 `commands.ts` 调用 | 满足：首次读取、解压、解析资产由代码完成；纯函数无 agent 决策 | 满足（原子存在且导出）：可跨壳复用，仓库内当前只有工具与命令两个消费者；agent 只能经 `count_tokens` 接触粗粒度计数 | P2 可增批量/分项 API；未知符号填 `-1` 仍按长度计数（`tokenizer.ts:169,212`）待验证，P3 |
| Plugins 标准页与能力状态 | 宿主通用界面/只读元数据 | `token-calculator/src/api.ts:45-56`；`dafeiyu/src/remote.ts:50-53` | 不适用：只展示，开关由宿主通用壳执行 | 不适用 | 无 |

### home-backup

bundle 与内部包均为 `home-backup`。P1 第 6、7 条已修复（2026-12-24，提交 `fix(home-backup): guard destinations and add verified restore`）：新增 `home_backup` agent 工具与包根原子，目标目录在挂载及所有公开原子内校验，格式 2 快照带逐文件大小/哈希/角色与目录清单，列表/校验区分有效、旧格式未验证、异属与损坏，恢复提供只读确定性计划、离线租约前置、条件写入与显式回滚。它仍无 CLI、斜杠命令、Remote 或设置表单；配置仍为 YAML-only。离线恢复入口是从独立 Node 进程调用的库函数 `executeOfflineRestore`，不是包 bin。

| 动作/入口 | 类型 | 实现形态（入口→实现） | 规则一判定与证据 | 规则二判定与证据 | 缺口与改进方向（优先级） |
|---|---|---|---|---|---|
| agent 工具、CLI、命令、RPC、自定义 UI | agent 工具 + 库 API | `home-backup/src/tools.ts` 的 `home_backup`（`snapshot/list/verify/restore_plan/restore_execute`）经 `api.ts` 的 `ctx.inject(['tools'])` 注册；`src/index.ts` 从包根导出全部原子与离线入口 | **已修复／已验证**：立即备份、列表、校验、恢复计划与执行由工具动作和代码完成，agent 只给动作、快照名、选择集与计划摘要 | **已修复／已验证**：底层 `runBackup/snapshot/backupNow/listSnapshots/verifySnapshot/planRestore/executeRestore*/pruneSnapshots` 均可单独调用；工具为可选快捷层，离线恢复经 `executeOfflineRestore` | 无 CLI/命令/RPC/设置表单（不在本次范围）；测试见 `tests/tools.spec.ts` |
| 配置解析与默认值 | 生命周期 | `home-backup/src/api.ts:56-64,96-124` | 满足（解析）：挂载时默认与校验由代码，目标目录安全性在创建任何定时器/租约前校验；改配置仍需手写 profile `cordis.patch.yml` 的 `home-backup` 行 | 部分满足：仅挂载时一次性解析；仍无配置读取/修改 API | P3 配置服务保持待处理 |
| 定时器、启动延迟、重叠保护与停用释放 | 生命周期 | `home-backup/src/api.ts` 的 `apply`：租约、定时器、调度跳过与 dispose；快照执行经 `backup.ts` 目标队列 | 满足：调度、防重入、清定时器、等待在途与释放实例租约由代码完成 | **已修复／已验证**：调度调用与手工 `backupNow` 共用 `runBackup` 与每目标队列，不再只是私有闭包；时钟冲突与并发见 `tests/concurrency.spec.ts` | 定时触发在运行期间跳过，手工运行排队；见 README 已知限制 |
| 首次及周期快照创建 | 生命周期/复杂动作 | `src/backup.ts` 的 `runBackup`/`snapshot`/`backupNow`：安全校验→唯一 staging→复制→格式 2 manifest/完整性→拒绝重名→原子 rename→归属 prune→失败只清自身 staging | 满足：全部确定步骤由代码完成，无 agent 参与；源树含链接显式拒绝 | **已修复／已验证**：`snapshot()`/`backupNow()`/`runBackup()` 从包根导出，供工具与调度共用；同名并发显式 `HOME_BACKUP_SNAPSHOT_EXISTS`，不覆盖已有快照或在途暂存 | 测试见 `tests/backup.spec.ts`、`tests/concurrency.spec.ts`、`tests/destination.spec.ts` |
| 复制范围与 profile/凭据复制 | 生命周期/确定步骤 | `home-backup/src/backup.ts` 的 `copyProfileConfig`/`copyCredentials` 与 `integrity.ts` 的角色归类 | 满足：选哪些路径、缺条目报错、跳过点目录、凭据默认不复制由代码决定；逐文件完整性与角色由代码生成 | 部分满足：复制策略仍与快照创建耦合，无独立预检/干跑原子 | P3 抽“按选择集复制/预检”原子保持待处理；凭据仅在 `credentials: true` 且存在时复制并记录大小/哈希，不含明文 |
| Manifest 写入与挂载时清单告警 | 生命周期/只读核对 | `backup.ts` 写入格式 2 manifest；`verify.ts` 的 `listSnapshots`/`verifySnapshot`；`api.ts` 的 `reportDisappeared` 使用带 home 的共享归属扫描 | 满足：manifest 生成、逐文件大小/`SHA-256` 校验、目录成员/额外文件/链接/路径逃逸检测与清单告警由代码完成 | **已修复／已验证**：清单读取、列表与校验原子从包根导出；列表稳定报告 valid / legacy-unverified / foreign-home / corrupt，格式 1 不谎报健康 | 测试见 `tests/ownership.spec.ts` |
| 保留份数清理 | 生命周期/删除 | `backup.ts` 的 `pruneSnapshots`/`pruneOwnedUnlocked` → `ownership.ts` 的 `scanOwnedSnapshots`/`isOwnedSnapshotDirectory` | **已修复／已验证**：仅在安全目标上运行；只删除共享判定确认的当前 home 真实 `snapshot-*` 归属目录（格式 1 或 2、普通可解析 manifest、名称/home 一致、非链接），删除前复查 | **已修复／已验证**：`pruneSnapshots` 可独立调用，创建后保留清理共用同一实现 | 原 P1 安全缺口关闭；异属、损坏、缺 manifest、仅同名、暂存、无关文件与链接永不删除且不计数；见 `tests/ownership.spec.ts`、`tests/destination.spec.ts` |
| 卸载时可选外部清理 | 生命周期/宿主删除 | bundle `package.json` 声明 `externalCleanup`；`plugin-manager/src/external-cleanup.ts` 调用 `home-backup` 包根的目标安全与归属扫描原子 | 满足：校验与删除由宿主代码执行；默认保留、显式选择才删 | **已修复／已验证**：与定期清理共用 `scanOwnedSnapshots`/`isOwnedSnapshotDirectory` 与目标别名检查，不再两套判定；格式 1 旧行为保留且格式 2 可清理 | 跨包测试 `plugin-manager/tests/home-backup-shared.spec.ts` 与既有 `external-cleanup.spec.ts` |
| 手工立即备份、恢复、列表与校验 | agent 工具 + 包根原子 | `home_backup` 工具与 `src/backup.ts`/`verify.ts`/`restore.ts`：立即备份、列表、校验、`planRestore` 确定性只读计划、`executeRestore`/`executeOfflineRestore` | **已修复／已验证**：计划先完整校验快照，列精确覆盖/新增/目录/冲突；恢复不恢复 manifest、不删未覆盖数据、不越出目标；执行重验计划摘要与目标，活跃主目录拒绝并指向离线入口；覆盖前保存回滚副本，条件写，失败回滚，回滚失败显式保留目录 | **已修复／已验证**：每步均为独立包根原子，工具为快捷组合，离线入口为独立 Node 进程库函数；占用证明限于挂载 home-backup 的实例租约（未挂载本插件的 profile 不持租约，通用 home 锁属核心后续） | 测试见 `tests/restore.spec.ts`、`tests/tools.spec.ts`、`tests/destination.spec.ts` |

### memory

内部包为 `memory` 与 `ui-memory`。本 bundle 注册 3 个 agent 工具（`memory_write`、`memory_forget`、`memory_search`）与 1 个斜杠命令 `/memory`，同时向模型注入静态提示词段；`ui-memory` 只提供配置表单。核心记忆操作已把主题归档、id、版本守卫、归档追加与搜索排序放在 `global-memory.ts` 中由工具和命令复用；主要缺口是共享存储原子未成为服务、迁移脚本另写一套写入逻辑，以及配置表单编辑的旧字段已不进活写路径。

| 动作/入口 | 类型 | 实现形态（入口→实现） | 规则一判定与证据 | 规则二判定与证据 | 缺口与改进方向（优先级） |
|---|---|---|---|---|---|
| `memory_write` | agent 工具（根 agent） | `packages/uitstalie/memory/src/tools.ts:49-122` → `global-memory.ts:644-711`：分类拒绝、规整、生成 id、同主题旧条目归档、版本守卫与一次重试 | 满足：agent 只给 `topic`、`text`；不拼文件、格式、id 或归档 | 单原子快捷：本身可直接调用；底层函数仅从包根导出（`api.ts:168-192`），未提供 Cordis 服务或 RPC | P2 可用已算出的 `classification.topic` 做缺省/校验（`global-memory.ts:649-671`），保留显式主题 |
| `memory_forget` | agent 工具 | `memory/src/tools.ts:125-183` → `global-memory.ts:824-920` | 满足：按 topic/id 选择、活动条目归档、归档条目删除、版本重试全在代码内 | 单原子快捷；`/memory forget` 复用同一函数（`memory/src/commands.ts:124,134`） | P3 如需批量维护可加可选组合，保留单条原子 |
| `memory_search` | agent 工具（子 agent 可用） | `memory/src/tools.ts:186-248` → `global-memory.ts:721-775`，上限 10 条/8 KiB | 满足：读取、匹配、活动优先排序、截断与渲染由代码完成 | 单原子快捷；原子函数未作为服务/RPC 向其他壳开放 | P2 导出共享服务并考虑 list/stats 只读原子；目前列表/统计只在人类命令 |
| `/memory list` / `/memory stats` | 斜杠命令只读查询 | `memory/src/commands.ts:43-60,63-114`；复用 `readGlobalMemory` | 满足：读取、截取、统计与渲染由代码；仅人类入口 | 不适用：只读展示 | P2 agent 无等价 list/stats 工具 |
| `/memory forget …` | 斜杠命令写入 | `memory/src/commands.ts:68-69,117-143` → `forgetGlobalEntries` | 满足：解析后调用同一原子，无 agent 组合 | 满足：同一原子被工具与命令两壳复用 | P3 正则可选统一到工具 schema 参数解析 |
| memory 提示词段 | 纯提示词 | `memory/src/api.ts:275`；`prompt.ts:22-29` | 不适用：仅说明能力归属与工具用法，不要求手拼路径/格式/归档 | 不适用 | P3 文案只禁旧 `.dsh/memory`，未点名 `GLOBAL.md` |
| 迁移脚本 dry-run/apply/rollback | 人工 CLI 组合（不在插件生命周期） | `memory/scripts/migrate-global-memory.ts:64-139` → `memory/src/migration.ts:781-784,859-987,1012-1044` | 满足：扫描、分类、报告哈希、备份、写归档与活动文件、日志、manifest、回滚均由脚本代码完成 | 部分满足：迁移自行实现 `mergeGlobalCandidates`（`migration.ts:786-817`）并用原生 `fs` 写文件（`:942-952`），绕过 `dshStore` 版本守卫与 `appendGlobalArchive`；缺共享“合并+守卫写”原子；脚本未列入 `memory/package.json:16-22` 的 `files` 也无 `bin`，安装后能否执行待验证 | P1 迁移走共享版本守卫原子；P2 纳入发布入口 |
| memory 配置表单 | 界面表单 | `packages/uitstalie/ui-memory/src/client/MemorySection.tsx:88-125`；`settings.ts:144-205` → configForms `mutate` | 满足（保存）：客户端数值校验、一次修订栅栏 RPC 写变化字段 | 不适用：配置保存原子；但 `memory/src/api.ts:253-258,264-278` 明确这些旧窗口/摘要设置不再进入活写路径，保存不改变记忆行为 | P2 接入真实行为或移除误导表单与文案 |
| 注册、释放与清理声明 | 生命周期 | `memory/src/api.ts:264-286`；`memory-bundle/package.json:28-38` | 满足：注册、工具/提示词/命令释放与 `$DSH_HOME/memory` 清理声明由代码/宿主完成 | 不适用 | 无 |

### personality

内部包为 `personality`、`ui-personality`、`persona-card`。本 bundle 注册 3 个 agent 工具（`personality_analyze`、`personality_apply`、`persona_state`）、2 个斜杠命令（`/persona`、`/director`）、4 个 Remote 方法（`readOutputStyle`、`saveOutputStyle`、`readWritingRules`、`applyWritingRules`）与一个插件页（输出风格、写作规则、角色卡区块）。写作规则与风格保存的代码直做程度最高；主要缺口在分析候选到应用的交接、不可验证的确认、角色卡导入没有端到端入口。

| 动作/入口 | 类型 | 实现形态（入口→实现） | 规则一判定与证据 | 规则二判定与证据 | 缺口与改进方向（优先级） |
|---|---|---|---|---|---|
| 提示词段、角色卡加载与渲染 | 提示词/生命周期 | `packages/uitstalie/personality/src/api.ts:193-284`；`profile-prompt.ts:44-66`；`output-style.ts:237-258`；`writing-rules.ts:319-345`；`packages/uitstalie/persona-card/src/card.ts:159-177`；`provider.ts:175-185,216-275,287-294` | 满足：分组、排序、转义、预算、前 20 条常驻由纯函数完成；静态纪律与座位简报是纯提示词，规则一不适用 | 不适用：纯渲染/解析器已独立导出，无 agent 需叠加的用户流程 | 无效卡跳过、写入失败保留旧缓存属显式容错，无规则缺口 |
| `personality_analyze` | agent 工具只读 | `personality/src/agent-tools.ts:48-117` → `analyze.ts:148-183,204-312` | 满足：范围、会话过滤、事件扫描、归类、聚合、置信度、截断全在代码；identity 被拒绝（`:205-208`） | 满足：独立只读原子；不自动串到 apply 是正确的确认边界 | P3 候选实际是命中整句、置信度仅按出现次数（`:168-175,277-300`），文案宜称启发式证据检索 |
| `personality_apply(candidates)` | agent 工具写入 | `personality/src/agent-tools.ts:125-251` → `apply.ts:67-99` → `global-store.ts:325-360,384-468` | 部分满足：`confirm` 字面量、批大小、单条上限、identity 拒绝、版本守卫、一次 stale 重试由代码；但模型须从分析结果手工重填 kind/name/text/evidence，evidence 只查非空不核对来源，`confirm:true` 只是模型提交的布尔值（`apply.ts:73-85`） | 部分满足：有批量 apply 组合与 upsert 原子，但 `analyze` 返回的 `candidateId` 不被接受，底层原子也未作为模型可调工具开放 | P1 用候选 ID/服务端快照绑定 analyze→apply 并核对来源，增加用户确认记录或令牌；批次逐条落盘，前条成功不因后条失败回滚（`:81-97`），需明确批量契约 |
| `personality_apply(writingRules)` | agent 工具 CRUD | `personality/src/agent-tools.ts:155-171,253-265` → `writing-tool.ts:64-105` → `writing-rules.ts:267-345` | 满足：文本规整、id 生成/冲突后缀、order 默认与校验、启停、上限、预览、版本写入与一次重试全在代码；agent 只作语义选择 | 满足：`mutateWritingRules/preview/split/read/write` 是纯/独立原子；`runWritingRuleAction` 是可选单动作组合；可逐动作调用 | P2/P3 只读 list/preview 也被非子 agent 与 `confirm` 门控（`agent-tools.ts:232,254-256`），子 agent 不能查询；缺 move/批量重排 |
| 输出风格面板与 `remote.personality` | RPC 与界面表单 | `ui-personality/src/client/OutputStyleSection.tsx:107-200` → `store.ts:267-291` → `personality/src/remote.ts:199-258`；原子 `output-style.ts:119-225` | 满足（保存）：两槽位读取、暂存、枚举校验、`expectedVersion`、守卫写入、stale 恢复由代码完成 | 部分满足：`saveOutputStyle` 是界面组合 API，底层 parse/validate/render/read/write 导出；agent 没有风格工具或命令，不能单独调用任一原子 | P2 抽共享服务并视产品边界暴露可选 agent 工具；保存只刷新页面不刷新在线 agent（`remote.ts:246-258`、`api.ts:160-175`），需发布刷新或界面明示 |
| 写作规则面板增删改、启停与预览 | RPC 与界面动作 | `ui-personality/src/client/WritingRulesSection.tsx:86-118,131-135,175-248` → `store.ts:368-442` → `remote.ts:266-342`；原子 `writing-rules.ts:134-188,267-345` | 满足：一次按钮一个动作；版本随请求、Host 校验、规整、限额、读改写、stale 冲突重载由代码完成 | 满足：界面、RPC、工具共享同一组纯原子，controller 方法只是可选快捷层 | P3 新增失败仍清空表单、编辑失败仍退出编辑态（`WritingRulesSection.tsx:95-100,113-117`），应仅成功后清稿 |
| 写作规则排序/移动 | 界面字段与工具字段 | 界面只编辑整数 `order`（`WritingRulesSection.tsx:187-191,238-242`）；工具只有 `update.order`（`writing-rules.ts:292-297`）；渲染排序 `splitWritingRules`（`:337-345`） | 部分满足：渲染按 order 再 id 排序由代码完成，但调用方需自行换算整数并多次 update、处理部分失败；存储 YAML 保留文件顺序（`:177-188`） | 部分满足：纯排序/变更原子已有，但 `mutateWritingRules` 的 switch 无 move/reorder（`:267-311`），无批量重排 RPC 或工具 | P2 增 `move/reorder` 原子与界面快捷，保留逐条 update |
| `/persona list` / `use` / `off` | 斜杠命令 | `persona-card/src/commands.ts:54-61,146-198`；`provider.ts:325-339,354-356` | 满足：解析、已加载卡校验、会话内选择、列表标记由代码直接执行；不写卡、配置或日志（`commands.ts:5-8`） | 满足：简单原子命令，底层 `PersonaCommandTarget` 可复用 | 只选择已有卡，无导入/编辑/删除卡；能力默认关闭但命令不受门控（`provider.ts:283,325-356`） |
| `/director show` / `set` / `clear` | 斜杠命令 | `persona-card/src/commands.ts:89-143` → `provider.ts:341-352` → `director.ts:53-119`；每轮结束重发 `provider.ts:319` | 满足：去空白、800 字节上限、消息生成、surface 替换、清理占位由代码完成 | 满足：单命令完成原子语义 | 仅进程内每会话一条（`director.ts:6-10`）属明确限制 |
| `persona_state` | agent 工具（会话状态） | `persona-card/src/state.ts:298-371`；合并校验与预算 `:237-268`；depth-0 消息 `:180-201`；注册 `provider.ts:295` | 满足：show/patch/revert/clear、schema 校验、1 KiB 预算、保留 20 版、消息替换由代码完成 | 满足：四动作是独立可组合原子，patch 自身封装校验/存储/消息同步为快捷动作 | 随 persona 能力注册且需选中卡声明 `state_schema`；状态不持久化为显式设计，无缺口 |
| 角色卡配置表单 active/maxBytes | 界面表单/配置 | `ui-personality/src/client/PersonaCardSection.tsx:72-99` → `ui-personality/src/client/settings.ts:118-132,153-165` → 共享 configForm mutate；`provider.ts:57-77` | 部分满足：暂存、空值 unset、数值转换、单次修订栅栏 mutate、volatile 校验由代码；但不校验 `active` 卡是否存在或可解析，任意字符串可保存，随后只告警并输出空段（`provider.ts:175-180,227-232`） | 满足：复用通用 configForms 与一次 mutate，无需用户拼路径；缺“校验并选择已安装卡”的领域原子 | P2 保存前核对已加载/可解析卡 ID 并回显错误 |
| Character Card V2/V3 导入→落盘→启用 | 纯库 API（未接入口） | `persona-card/src/api.ts:22-23` 导出 `importCharacterCard/parsePersonaCard/renderPersonaText`；`import.ts:43-110`；`card.ts:50-101`；读取格式为 frontmatter+正文（`provider.ts:85-101`）；除自身导出、文档、测试外无生产调用方 | 不满足（端到端）：纯代码完成校验、映射、提示覆盖隔离与警告，但没有序列化为 persona Markdown 并落盘的原子，也无调用导入器的 UI/工具/RPC/命令；`persona-card/README.zh.md:165` 明示无卡管理 UI，用户只能手写 `$DSH_HOME/persona/*.md`；交给 agent 时它只能用通用文件工具自行组合规范化与隔离 | 部分满足：解析、校验、渲染原子已有且纯、可跨壳；缺 serializer、受守卫保存/删除/列表服务与“预检→确认→安装→刷新”组合，agent 不能单独调用库原子 | P1（若导入属产品能力）补原子链与可选组合；若只交付纯库，则明确文档限制并降为 P3 |
| 旧档案迁移、默认文件 seed、清理与 watch 释放 | 生命周期 | `personality/src/api.ts:139-156`；`global-store.ts:374-424,545-568`；`defaults.ts:73-91`；bundle `package.json:28-47`；`provider.ts:268-273` | 满足：格式探测、版本守卫、冲突处理、seed 顺序、watch 清理均由代码完成 | 满足（内部组合）：解析/迁移/复制校验已拆函数，由宿主组合 | P2 迁移把所有解析异常都当旧格式（`global-store.ts:384-390`），损坏的新格式也会被移走，不会报错 |

### writing-lint

bundle 与内部包分别为 `writing-lint-bundle` 与 `tool-writing-lint`。本 bundle 注册 1 个 agent 工具 `writing_lint`，没有 CLI、斜杠命令、RPC、自定义 UI 或持久状态。工具每次调用在代码内完成抽取、调用检查器、去重排序、计数与渲染；但只接受进程可读的磁盘文件，包根只导出插件与类型，原子能力无法被其他壳或 agent 单独调用，`prompt_only` 规则文本也没有进入模型。

| 动作/入口 | 类型 | 实现形态（入口→实现） | 规则一判定与证据 | 规则二判定与证据 | 缺口与改进方向（优先级） |
|---|---|---|---|---|---|
| `writing_lint` 工具主流程 | agent 工具 | `packages/uitstalie/tool-writing-lint/src/tool.ts:53-156`；`src/index.ts:21-23` 注册；`lint.ts:146-166` | 满足（机检段）：一次 `execute` 内 `lintFiles` 与 `loadLintWritingRules`；校验、格式分类、抽取、检查、聚合、渲染由代码完成；agent 只选参数并消费结果 | 部分满足：是唯一整体入口，原子能力未作为公开可调用入口保留 | P2 补 `text` 内联输入、单规则/单分组检查与公开原子入口 |
| 参数校验、格式分类与默认规则 | 工具内部确定步骤 | `tool-writing-lint/src/lint.ts:113-135`；`extract.ts:69-85`；默认规则 `lint.ts:24-26` | 满足：拒绝空列表、空路径、不存在文件、不支持格式；`rules` 缺省为包内 `assets/rules.yaml`；未知格式不按文本读 | 部分满足：`documentInput`/`isExtractable` 仅模块导出，包根只导出类型与插件（`src/index.ts:9-22`），agent 不可单独调用 | P2 导出校验器；`rules` 参数易与用户 `WRITING_RULES.yaml` 混淆，仅 `existsSync` 后由检查器报错（`lint.ts:132-134`） |
| 文本抽取（OOXML） | 工具内部确定步骤 | `lint.ts:148-165`；`extract.ts:94-119,151-262` | 满足：docx/pptx/xlsx 自动解压抽可见文字到临时文件，最后还原文件名并 `finally` 清理 | 部分满足：仅模块导出，无独立入口 | P3 可导出为独立原子，价值较低 |
| 检查器规则文件读取与校验 | 工具内部确定步骤 | `assets/lint-text.mjs:30-51,127-139,425-438`；`lint.ts:187-192` | 满足：迷你 YAML 读取、必需段/分组/阈值/色板校验，规则错退出 2 并由父进程转错误 | 部分满足：`loadRules` 只在脚本内部；可独立运行 `node ... --check-rules`，但 bundle 未注册工具/命令/RPC，正常路径只能整包调用 | P2 暴露“读规则/验规则”原子 |
| 规则检查执行与结果聚合 | 工具内部确定步骤 | `assets/lint-text.mjs:158-173,337-396,441-498`；`lint.ts:176-207`；渲染 `tool.ts:13-47` | 满足（计数）：命中按 `check/offset/excerpt` 去重排序，`counts`、`totalErrors` 由代码算；有 error 退出 1 仍按报告解析（`lint.ts:189`） | 部分满足：检查项、去重、聚合都在脚本内部；无规则 ID/分组筛选，`noInfo` 只过滤命中而计数仍含 info（`lint.mjs:491-493`） | P2 渲染每文件只列前 20 条非 info（`tool.ts:36`），超出时文本无省略提示但总数仍计入；结构化 `hits` 完整，宿主是否都交付待验证 |
| 用户写作规则读取、校验与排序 | 内部步骤与提示词材料 | `tool-writing-lint/src/writing-rules.ts:94-96,104-144,156-166,173-181`；汇总 `lint.ts:80-97`；每次调用 `tool.ts:154` | 满足：文件缺失为空文档，损坏、超限、重复 id 判错并返回 `unavailable`；agent 只按规则改文（判断，不属规则一） | 部分满足：解析/读取/切分已模块导出但包根不导出；无独立工具或 RPC，读取被无条件绑进每次 lint | P2 只回 `residentCount` 不回常驻正文；无 personality 时用户看不到前 20 条常驻正文 |
| `prompt_only` 规则与“交付前必须运行并修完 error” | 纯提示词 | `assets/rules.yaml:251-268` 共 17 条；仅 `--check-rules` 打印条数（`lint.mjs:436`）；工具描述 `tool.ts:57-63` 要求交付前运行并改完 error | 规则一不适用（需判断、不能机检）；但“必跑/必改完”只是描述，无交付钩子或门禁，何时运行、改后复检与零 error 确认仍由 agent 自控 | 不适用：纯文本规则无复杂动作可拆；缺口在送达与执行通道，不在原子拆分 | P1（若这些规则属本 bundle 交付）：`prompt_only` 文本未出现在 schema、报告或提示段，应注册常驻提示或明确归属；P2 若要强制机检，在交付链路加门禁（产品决策） |
| 交付闭环与文本回复 | 仅提示词约束 | 仅工具描述 `tool.ts:57-63` 与 README 声明；无交付钩子 | 部分满足（交付闭环）：触发 lint、修改文本、复检与确认零 error 未由代码强制；文本修复本身需语义判断，不属确定动作 | 不适用：无法拆纯判断动作 | P2 若“每次交付必过机检”是产品承诺，应在交付/消息发送链路提供代码门禁 |
| 插件装载、工具注册与释放 | 生命周期 | bundle `cordis.patch.yml:3-5`；`writing-lint-bundle/src/index.ts:7`；`tool-writing-lint/src/index.ts:13-23`；框架 `packages/core/tools/src/index.ts:177-187` | 满足：补丁注册一行，`apply` 注册工具，disposer 随插件释放 | 不适用：单行组合与注册是简单原子 | P3 取消信号未传 `execFile`（`lint.ts:185`），子进程不可随取消终止 |
| CLI、斜杠命令、RPC、HTTP、自定义 UI | 不存在 | bundle `src/index.ts:1-7` 为空；`tool-writing-lint/package.json:17-25` 仅根入口；locale 只有标题描述 | 不适用 | 不满足（就跨壳入口要求）：没有命令/RPC/HTTP/客户端动作；标准 Plugins 详情页开关由宿主提供，不属本包 | P2 原子能力不可经其他壳或 agent 单独调用 |

### workspace

bundle 为 `workspace-bundle`，内部包 `workspace-tools`；拆分出的内置 `workspace-storage` 不属于 bundle，但承载共享存储原子，一并核对。`workspace-tools` 在模型面注册 **42 个工具名**：4 个带动作的复合工具（`workspace_sessions`、`workspace_tasks`、`workspace_message`、`workspace_intents`）、6 个固定工具（`workspace_artifacts`、`ask_user_question_plus`、`workspace_context`、`workspace_records`、`read_inputs`、`workspace_judgment`）与 32 个按动作投影的细粒度工具。细粒度投影名为：`workspace_sessions_list_workspaces`、`workspace_sessions_list`、`workspace_sessions_get`、`workspace_sessions_run`、`workspace_sessions_start`、`workspace_sessions_append`、`workspace_sessions_prompt`、`workspace_sessions_stop`、`workspace_sessions_abort`、`workspace_sessions_fork`、`workspace_sessions_archive`、`workspace_sessions_compact`、`workspace_sessions_delete`、`workspace_sessions_job_kill`、`workspace_sessions_job_adopt`；`workspace_tasks_list`、`workspace_tasks_get`、`workspace_tasks_create`、`workspace_tasks_update`、`workspace_tasks_receipt`；`workspace_message_send`、`workspace_message_read`、`workspace_message_status`、`workspace_message_retry`、`workspace_message_edit`、`workspace_message_retract`；`workspace_intents_create`、`workspace_intents_get`、`workspace_intents_confirm`、`workspace_intents_correct`、`workspace_intents_history`、`workspace_intents_metrics`。本 bundle 没有自研 RPC、HTTP 或界面；相关界面均为宿主标准插件页。存储路由、镜像、迁移、卸载保护由内置组件代码完成；业务层的确认链、细粒度投影与跨步骤组合仍有缺口。

| 动作/入口 | 类型 | 实现形态（入口→实现） | 规则一判定与证据 | 规则二判定与证据 | 缺口与改进方向（优先级） |
|---|---|---|---|---|---|
| `workspace_sessions` 与 15 个细粒度投影 | agent 工具复合+投影 | `packages/uitstalie/workspace-tools/src/sessions.ts:691,1044`；`split.ts:75-140`；`run/start` `:1843-1899,2201-2244`；投递 `:1917-1940` | 部分满足：`run/start` 把建会话、决策行、投递、关系写入封进代码；但 `append/prompt/abort` 经 `deliverToSession` 不写决策行；`linkDispatchDecision` 失败只告警（`:2129-2176`），`taskId` 不存在时验证静默返回（`:1668-1689`） | 部分满足：已有可选 `run/start` 组合并保留 append/prompt/stop 等单原子；缺“建任务→派发→状态推进”组合；复合与投影的租约分类不一致：`list_workspaces` 复合被判 `write`（`lease.ts:88-91,148-152`），所有投影固定 `exempt`（`split.ts:39-41`） | P2 统一投递+决策+关系原子并让失败可见；P2 复合与投影共用一张租约分类表 |
| `workspace_tasks` 与 5 个细粒度投影（list/get/create/update/receipt） | agent 工具复合+投影 | `workspace-tools/src/tasks.ts:205,474`；create `:796-938`；update `:1109-1164`；receipt `:1175-1292,1321`；状态机 `:1440-1456`；`split.ts:143-168` | 满足（确定性校验/状态迁移）：覆盖校验、update 不能置 done、done 须带 `stateVersion` 或 `taskUpdatedAt`、对齐不足降级为 waiting_review/blocked 由代码执行；状态意图与内容由 agent 决定（语义） | 部分满足：create/update/receipt 可单独调用；缺派发任务组合；`workspace_tasks_receipt` 投影缺 `stateVersion/taskUpdatedAt`（`split.ts:164-166` 对比 `tasks.ts:215-218,356-370`），无法完成 done；`workspace_tasks_update` 缺 `requestId`；`decisions` 无投影 | P1 补齐投影必填参数并加对照测试；P2 增派发任务组合 |
| `workspace_message` 与 6 个细粒度投影 | agent 工具复合+投影 | `workspace-tools/src/messages.ts:290,467`；send `:1212-1371`；retry `:1535`；edit/retract `:914-983`；`split.ts:171-200` | 满足：目标/正文/紧急原因/引用校验、幂等、代码生成头、跨工作区授权、投递状态、引用解析由代码完成 | 基本满足：send 等为原子且投影保留；复杂“请求产物→通知持有方”缺组合，只能另发消息；`send` 与 `sessions.run/prompt` 两套投递/决策/关系代码重复 | P2 共用投递原子服务；P2 增“请求并通知”组合 |
| `workspace_intents` 与 6 个细粒度投影 | agent 工具复合+投影 | `workspace-tools/src/intents.ts:229,458`；create `:564-620`；confirm `:664-740`；correct `:753-847`；规则 `intent-rules.ts:117-143,156-247,308-346`；`split.ts:203-231` | 部分满足（核心缺口）：字数、引文子串、锚点、推断原因、版本与覆盖校验由代码完成；自然语言拆成 items 属语义判断，但 `confirm` 只记录调用者自述的 `decision`（`:664-740`），不校验用户是否真的确认，也不关联 `ask_user_question_plus` 回答；`correct` 要重传全部 items（`:766-768,794`），未提供增量修正 | 部分满足：规则函数仍是包内原子，尚未成为独立服务；缺“记录用户确认证据→确认卡版本”的代码原子/组合；`workspace_intents_correct` 投影缺 `items`（`split.ts:219-222` 对比 `intents.ts:266-269,766`），调用必失败 | P1 绑定可追溯确认证据；P1 补投影 `items`；P2 增量修正与预览 |
| `workspace_artifacts`（publish/reference/request/requests/grant/list/resolve） | agent 工具 | `workspace-tools/src/artifacts.ts:232,379`；publish `:456-551`；reference `:565-633`；request `:708-752`；grant `:888-954` | 满足：路径包含、类型、大小、内容哈希、稳定 artifactId、版本、引用校验、授权有效期由代码完成 | 部分满足：动作原子齐全；跨工作区 `request` 只排队，不通知持有方，请求方要另发消息，持有方再 `requests→grant` | P2 增“请求并通知”组合或推送；P3 其余保持 |
| `workspace_context`（read/write） | agent 工具 | `workspace-tools/src/context.ts:40,103-150`；版本卡 `state.ts:278-290` | 满足：分节合并、日期/版本、哈希卡、刷新索引由代码完成；里程碑内容是 agent 写的语义 | 不适用：简单读写原子；`writeCaseState` 先读再加一，无期望版本保护，并发覆盖风险 | P2 加 CAS/版本守卫，不改变工具形态 |
| `workspace_records`（read/append/upsert/sync） | agent 工具 | `workspace-tools/src/projects.ts:662,723-782`；append/upsert `:741-764`；sync `:512` | 部分满足：术语行格式、去重、上限与三份投影生成由代码完成；但何时抽取术语、何时调用 sync 由 agent 维护，真源写入不自动刷新（`:741-764`），投影可能陈旧 | 部分满足：原子读写已有；缺写入后自动刷新或返回最新投影的组合/钩子 | P2 自动刷新或事务式组合 |
| `workspace_judgment` | agent 工具 | `workspace-tools/src/judgment.ts:34,79-95`；`ledger.ts:176` | 满足：行 id、时间、会话、轮次由代码完成；判断理由属语义内容由 agent 表达 | 不适用：单次追加原子 | 无 |
| `read_inputs` | agent 只读工具 | `workspace-tools/src/read-inputs.ts:455,551-590`；指标/决策 `:254-420` | 部分满足（顾问性）：指标与 decision/confirmation 由代码算；但它只读且不阻断后续工具（`:462-463` 明示），是否先调用并遵守取决于 agent | 不适用：复杂写原子；判定函数可作可复用原子被其他壳调用 | P2 若需强制约束，应绑定到执行层，不能只停留在提示 |
| `ask_user_question_plus` | agent 工具 | `workspace-tools/src/ask.ts:67,81-121`；派发者检测 `:133-150` | 满足（保护）：非 super 且本轮由 `[workspace_message]` 或 `[workspace_session]` 启动时拒绝直问用户并指明回报对象（`:85-95`）；否则转宿主 `userQuestions.ask` | 不适用：简单包装；回答只返回调用者，不回写意图卡或确认记录 | P2 纳入确认链缺口 |
| 提示词段与完成通知 | 纯提示词/生命周期 | `workspace-tools/src/api.ts:195-203`；`prompt.ts:34-41,53-67`；`completion.ts:69-97,118-140` | 部分满足：回复至多一次、发后结束回合、不轮询、跨工作区先推荐并确认等协作规则写成模型指令，由 agent 自觉执行，代码不校验 | 不适用：提示词；完成通知只在 `completionNotice:'task-bound'` 时由代码在回合结束触发，不推进任务状态 | P2 把必须执行的互斥/顺序约束下沉到执行器 |
| 维护脚本 | 维护 CLI（非斜杠命令） | `workspace-tools/scripts/workspace-storage-migrate.ts:43-82`（migrate/dry-run/rollback/verify/status/drill）；`workspace-decisions-segment.ts:69-74` | 满足：全部为代码原子操作，无 agent 组装 | 不适用：维护脚本；复用存储包导出函数 | 无 |
| 内置 workspace-storage 的路由、镜像、迁移与卸载保护 | 内置组件/生命周期 | `packages/uitstalie/workspace-storage/src/index.ts:82-94`；路由 `workspace-storage-route.ts:64-78,121-143,173-193`；镜像 `workspace-storage-mirror.ts:86-122,135-159`；保护 `removal-guard.ts:53-95`；迁移 `workspace-storage.ts:754-797,839-865,877-899`；双写 `workspace-storage-dual.ts:65-78,406-438` | 满足：非法模式报错、v2 转发或 unified 播种、镜像差异拒绝 `WORKSPACE_STORAGE_DIVERGED`、迁移/回滚/演练/校验、运行中会话或活动任务阻断卸载均由代码完成；不可读任务按阻止项失败关闭 | 满足：共享原子已下沉内置包，由基础组合消费；但业务原子（任务、消息、意图、产物、记录）仍在可移除内部包，只有部分服务被内置探针复用，`workspaceTasks` 服务基本无生产消费者 | P2/P3 继续下沉任务/消息/确认原子服务，工具只做模型适配与可选组合 |
| 标准 Plugins 页开关、卸载计划与清理勾选（宿主通用） | 界面与 RPC 宿主壳 | `packages/boot/plugin-manager/src/index.ts:515,1489,1727,1822`；`packages/client/ui-plugin-manager/src/client/PluginManagerPage.tsx:789-811,1598-1660` | 满足：开关、卸载计划、确认与清理勾选调用 Remote，卸载保护同步校验 | 不适用：标准壳，不属 workspace 专用 UI；本 bundle 无意图卡/任务/产物界面数据通道 | P3 若需要人工确认界面，另行确定产品范围 |

## 跨包共性问题

1. **入口不对称，原子只在单一壳内。** models 的路由管理只在浏览器 store，personality 的风格与规则 Remote 只服务界面，home-backup 与 writing-lint 的原子只存在于模块私有/未导出函数。其他壳与 agent 既不能调用快捷组合，也不能调用底层原子，规则二要求的“多个壳复用”没有成立。
2. **领域规则散落在浏览器 store。** models 的协议默认值、routeId 清洗、模型投影、路由物化与多步写入只在 `ui-models-dev`；fwk-core 的开关等待与两行设置聚合只在 `ui-dafeiyu`/`ui-tool-dsh-store` 控制器。代码确实执行了这些步骤，但换了壳（CLI、agent 工具、RPC）就无法复用，且前端逻辑与宿主/llm-plus 已出现重复投影。（2026-12-24：其中关于 `ui-dafeiyu`/`dafeiyu` 能力开关等待的部分随能力门删除而不再适用；两行设置聚合的观察仍保留。）
3. **“工具由代码实现”不等于规则一满足。** workspace 的单动作工具很完整，但跨动作一致性（先建任务再派发再回写、写入记录后刷新投影、请求产物后通知持有方）仍靠 agent 记顺序；`confirm` 只收模型自述；writing-lint 只收文件而让 agent 负责落盘草稿；fwk-core 让 agent 手写技能 YAML；home-backup 让用户/agent 手工复制文件恢复。
4. **确定性失败被回退吞掉。** fwk-core `readRegistry` 异常返回空表后继续成功写索引；models-dev 的 `listCatalogModels` 失败被页面当空列表，空子集随后省略 `models` 退化为跟随全目录；fwk-core 开关 `settle` 以门值相等为完成条件，可能提前结束或看不到之后的激活失败。这些缺陷会直接影响“动作已由代码完成”的判断。（2026-12-24：其中关于 fwk-core 能力门 `settle` 的部分随能力门删除而不再适用；其余发现仍保留。）
5. **同一规则有多份实现或投影。** token-calculator 的上限与格式在工具/命令各写一份且文案已分叉；models 的投影在 `llm-plus` 与浏览器各一份；memory 迁移绕过共享原子、直接用原生文件写入；home-backup 定期清理只按前缀，卸载清理却严格校验 manifest；workspace 的投递/决策/关系在 sessions 与 messages 两套代码中重复。共享原子未成为唯一实现时，快捷层很快漂移。
6. **提示词承载了本应由代码保证的确定约束。** writing-lint 的 `prompt_only` 文本没有送达模型，“交付前必跑并改完 error”只是描述；workspace 的确认、回复至多一次、不要轮询等写在提示词中，`read_inputs` 只给出判定不阻断。需要语义判断的修复与措辞应留在 agent 侧，但校验、顺序、互斥、权限与可审计确认应由执行层保证。

## 优先级排序的改进方向

**P1（高，先处理确定性与安全性）**

1. ~~fwk-core：宿主提供可等待终态与错误的能力开关原子，界面等待运行态，不只比较门值（`ui-dafeiyu/src/client/store.ts:166-177`；`dafeiyu/src/api.ts:733-747,845-899`）。~~ **【已撤回／被新决策取代｜2026-12-24】** 能力列表与通用能力门已删除；不再修“等待能力门值”，各功能主开关归所属插件自己的逻辑、页面或配置。
2. **【已修复／已验证｜2026-12-24｜提交 `fix(fwk-core): enforce conditional store writes and write boundaries`】** fwk-core：为 `store-atom` 增加 `createIfAbsent`/条件写，把规则与技能的命名空间校验与查重收进领域原子并在写入边界强制，不靠工具描述阻止通用文件工具（`tool-dsh-store/src/rules.ts:138-141,184-216`；`store-atom/src/store-ops.ts:118-129`）。实现：`createFile` 走 `createIfAbsent`，`writeFile` 必须携带 `expected` 走 `replaceIfVersion`，文件 `remove` 必须携带 `expected` 走 `deleteFile`，冲突以 `FS_ALREADY_EXISTS` / `FS_NOT_FOUND` / `FS_STALE_VERSION` 区分；规则/技能领域原子按存储根串行化并校验、查重后条件落盘；`store-atom/src/boundary.ts` 对通用文件工具、`fs/*-intent` 槽与原始 `ctx.fs` 写入/编辑/补丁/移动/删除全部拒绝并指向 `manage_rules`/`manage_skills`。测试：`store-atom/tests/service.spec.ts`、`tool-dsh-store/tests/boundary.spec.ts`、`tool-dsh-store/tests/domain.spec.ts` 通过。
3. **【已修复／已验证｜2026-12-24｜提交 `fix(fwk-core): enforce conditional store writes and write boundaries`】** fwk-core：`workspace_index` 读取注册表异常必须显式失败，只有服务未挂载才可为空；在写全局索引前确认模型完整（`workspace-index.ts:530-537,953-964`）。实现：挂载的 `workspaceRegistry.list()` 抛错或返回非数组时，`status`/`check`/`refresh`/`dryRun` 均以 `WORKSPACE_INDEX_REGISTRY_FAILED` 显式失败；同级目录发现失败、根扫描失败或标记非法在写任何索引/结构/AGENTS 标记前以 `WORKSPACE_INDEX_MODEL_INCOMPLETE` / `WORKSPACE_INDEX_MARKER_INVALID` 中止。测试：`tool-dsh-store/tests/workspace-index.spec.ts` 覆盖未挂载可空、挂载抛错四动作显式失败且零写入、扫描失败时文件内容与 mtime 未变。
4. workspace：补齐 `workspace_intents_correct` 的 `items` 与 `workspace_tasks_receipt` 的 `stateVersion/taskUpdatedAt` 投影，并为复合工具与所有投影增加参对照测试（`split.ts:164-166,219-222`）。
5. workspace：把意图确认绑定到可追溯的用户回答/受控消息或回合记录，接受可校验证据或确认令牌，不再只信模型提交的 `decision`（`intents.ts:664-740`；`ask.ts:81-121`）。
6. **【已修复／已验证｜2026-12-24｜提交 `fix(home-backup): guard destinations and add verified restore`】** home-backup：所有公开原子与挂载在创建/复制/重命名/删除前强制 `destination` 位于 `$DSH_HOME` 之外且不等于或包含它；`src/destination.ts` 同时比较解析路径与经最近存在祖先 `realpath` 规范化后的路径，拒绝 `..`、绝对/相对逃逸、分隔符/盘符/大小写与符号链接/junction 别名，合法同级目录、外部别名与默认路径仍可用。保留清理、公开 `pruneSnapshots` 与宿主卸载 `externalCleanup` 共用 `src/ownership.ts` 的 `scanOwnedSnapshots`/`isOwnedSnapshotDirectory`：只删除格式 1 或 2、普通可解析 manifest、名称与目录一致、home 规范化等于当前 home、目录本身非链接/reparse 的真实 `snapshot-*`；异属、损坏/缺失 manifest、仅同名目录、暂存、无关文件与链接不删除也不计入保留份数，删除前复查。测试：`home-backup/tests/destination.spec.ts`、`ownership.spec.ts`、`plugin-manager/tests/home-backup-shared.spec.ts`、`external-cleanup.spec.ts` 通过。
7. **【已修复／已验证｜2026-12-24｜提交 `fix(home-backup): guard destinations and add verified restore`】** home-backup：包根导出 `snapshot/backupNow/runBackup`、`listSnapshots`、`verifySnapshot`、`planRestore`、`executeRestore`、`executeRestoreWithDigest`、`executeOfflineRestore`、`pruneSnapshots` 及共享判定原子；插件经 `ctx.inject(['tools'])` 注册 `home_backup` 工具（`snapshot/list/verify/restore_plan/restore_execute`），底层原子仍各自可单独调用。格式 2 快照记录逐文件大小/`SHA-256`/角色与目录清单；列表报告有效/旧格式未验证/异属/损坏明确状态，校验逐份检查缺失、截断、篡改、清单与文件不一致、路径逃逸、额外文件/目录与链接，格式 1 标为 `legacy-unverified`/`unverified-legacy` 且拒绝恢复。计划只读、确定性并绑定快照摘要与目标状态哈希；执行在 `<home>/state/home-backup` 离线锁下重验快照与目标，计划过期、新冲突、活跃主目录均拒绝且不改目标；覆盖前保存回滚副本，条件替换哈希匹配，新增用原子不替换硬链接，失败回滚并清理临时物，回滚无法确认时以 `HOME_BACKUP_ROLLBACK_FAILED` 报告实际状态并保留回滚目录。定时与手工共用 `runBackup` 与每目标队列，唯一暂存，同名冲突显式失败不覆盖；凭据仅在快照包含且显式选择时恢复，计划/结果/错误/日志不含凭据内容。测试：`home-backup/tests/backup.spec.ts`、`inventory.spec.ts`、`index.spec.ts`、`ownership.spec.ts`、`concurrency.spec.ts`、`restore.spec.ts`、`tools.spec.ts` 通过。已知限制：占用证明基于 home-backup 实例租约与离线锁，不挂载本插件的 profile 不持租约，恢复前需停止所有使用目标 home 的 `dsh` 进程；离线入口为独立 Node 进程调用的库函数 `executeOfflineRestore`，未添加包 bin 或 CLI；源树中的符号链接/junction 被显式拒绝，旧格式无法校验恢复，未做增量快照与加密。
8. models：把提供商默认值、校验、路由物化与多步写入从浏览器 store 下沉宿主应用服务，暴露 agent 工具/RPC，同时保留 `settings.mutate`/`credentials.set` 作为可自组合原子；统一 `extraParams` 与路由 headers/body 的单一来源并补全或移除 headers 配置（`ui-models-dev/src/client/store.ts:397-461`；`models-dev/src/deepseek-extra-params.ts:13-14,44-62`）。
9. personality：`personality_apply(candidates)` 接受服务端候选 ID 或快照并校验 evidence 来源，确认改为可审计的用户记录/令牌；批量明确原子性或逐条返回契约（`agent-tools.ts:135-173`；`apply.ts:73-97`）。
10. personality：若 Character Card 导入属产品能力，补 `serializePersonaFile→parsePersonaFile→guarded save/list/delete→reload` 原子链与可选导入组合/界面，先展示警告与隔离字段再确认安装；否则明确只交付纯库（`persona-card/src/import.ts:43-110`；`api.ts:22-23`；`README.zh.md:165`）。
11. writing-lint：若 `assets/rules.yaml` 的 17 条 `prompt_only` 规则属本 bundle 交付，则注册常驻提示段或结果字段并补测试；否则修正 README 归属（`assets/rules.yaml:251-268`；`assets/lint-text.mjs:436`；`tool.ts:57-79`）。

**P2（中，补可复用原子与可选组合）**

- models：抽共享模型投影原子；目录列表失败显式报错；明确空 `modelIds` 语义，不得把加载失败退化为全量；提供宿主刷新入口与事件订阅。
- fwk-core：提供从字段生成规范技能文档/路径的结构化创建更新原子；把 `workspace_index refresh` 做成宿主服务并保留 `scope/dryRun/maxEntries`，提供可选 `refresh+check`；两行设置返回逐行结构化结果或由宿主事务保存。
- token-calculator：补消息、工具 schema 与模板的序列化和分项/批量统计原子，上层加可选预算快捷入口，保留 `count_tokens` 与 `/tokens` 的单文本用法；共享上限与格式化原子。
- home-backup：公开 `runBackup`/清单校验/保留清理原子与服务，提供可选 `backupNow`/`restore` 组合与配置读取 API；统一定期清理与卸载清理的快照判定。
- memory：把 `global-memory.ts` 的读取/写入/归档/搜索提升为 Cordis 服务或 RPC；迁移脚本改走带版本守卫的共享原子；补 agent 可用的 list/stats 只读原子；修复或移除已不生效的旧配置表单。
- personality：输出风格与写作规则 Remote 背后的服务共享给可选 agent 工具/只读工具，子 agent 可查询规则但不获得写权限；增加 `move/reorder` 规则原子；配置保存前校验 `active` 卡存在；设置保存后刷新在线 agent 或界面明示需重新装配。
- writing-lint：从包根导出/注册 `lintText`、规则读取校验、单规则或单分组检查与文本抽取原子；对每文件 20 条摘要上限加“省略 N 条”提示；把取消信号传入 `execFile`。
- workspace：统一 sessions/messages 的投递、决策行与派发关系原子；补“建任务→派发→回写状态”与“请求产物→通知→授权”组合；`workspace_records` 写入后自动刷新投影或提供事务组合；`workspace_context` 写入加版本守卫；若协作规则必须执行，将 `read_inputs` 与确认约束绑定到工具执行层；统一复合与投影的租约分类表。

**P3（低，文档、一致性与小改进）**

- 修正文档与实现的差异：models-dev 声称可手工添加目录外提供商但页面无该控件；`prompt_only` 的文档定位；memory 提示词只禁旧路径而不点名全局文件；`personality_analyze` 的“置信度”实为出现次数阈值，应称启发式证据检索。
- 对齐重复文案与状态语义：token-calculator 工具与命令的格式化/上限文案、未知符号计为 `-1` 的风险需运行确认；`workspace_index` 的 status 与 check 实际同算；fwk 设置失败行与 index 部分失败提示；personality 规则表单失败后保留草稿。
- 保持已通过项不被过度封装：token 的 `countTokens`、memory 的三工具、personality 的写作规则逐动作、workspace 的复合+细粒度投影与 task/artifact 原子都应保留单独调用能力；只在之上增加可选快捷组合。

## 待验证事项与产品决策

- **仅静态源码核对，未运行测试、构建或应用。** 以下事实需运行确认：fwk-core 能力开关在异步 provider 下的实际等待/失败时序；通用文件工具在具体 profile 与沙箱下能否触达 `.dsh/rules`、`.dsh/skills`；workspace 的 `workspace_intents_correct` 与 `workspace_tasks_receipt` 投影是否被真实调用；models 的 `deepseek-extra-params` 由哪个 Loader 行挂载、`settings.mutate` 是否触发热更新；memory 迁移脚本在安装包中是否可执行；writing-lint 宿主是否把完整结构化 `hits` 交给模型；home-backup destination 配置异常时的实际文件行为。
- **产品决策一：** agent 是否应直接管理模型路由、额外请求参数与恢复/立即备份；若答案是是，对应 P1 的工具与宿主服务是规则一成立的必要条件，而不只是体验改进。
- **产品决策二：** 意图确认、人格候选应用是否需要可验证的用户同意证据，还是接受“提示词纪律+模型提交 `confirm:true`”；这决定确认原子做到什么强度。
- **产品决策三：** Character Card 导入是交付给用户的导入功能，还是仅供其他壳使用的纯库；若是前者，P1 导入链必须补齐并同步文档；若是后者，应明确不支持用户直接导入。
- **产品决策四：** writing-lint 的“交付前必跑并改完 error”是否升级为代码门禁，以及 `prompt_only` 文本应由本 bundle 常驻提示还是由其他能力注入；纯提示词项不适用规则一，但当前未送达的事实仍需处理。
- **产品决策五：** workspace 的业务原子（任务、消息、意图、产物、记录）是否继续留在可移除外置内部包，还是继续下沉为内置稳定服务；这决定规则二的“跨壳复用”下限。
