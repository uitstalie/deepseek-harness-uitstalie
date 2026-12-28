# 特性开关（feature flag）控制：评估与设计草案（2026-12-05）

> 状态：现行｜2026-12-28｜开关机制仍在使用；运行时默认值按 2026-12-09 拍板全开；定义点迁至 `packages/core/feature`，`FEATURE_NAMES` 当前为 15 项（`softToolPolicy` / `agentInstructions` / `toolPairRepair` / `compactionUnload` / `compactionWholeTurnUnload` / `signalDiscipline` / `workspaceRole` / `subagentPresetDefault` / `headlessPolicy` / `alwaysVisibleTools` / `workspaceDecisionSeam` / `workspaceDispatchRelations` / `workspaceStorageMirror` / `providerDeveloperInstructions` / `systemReminderFence`），`sessionIndexStatus` 与 `sessionSearchDefaultBundle` 已删除，`FeatureDefinition.requires` 在加载期校验依赖并拒绝非法组合；四个零读取空壳开关已删除；其余原生分支行为按「纯通用能力 / 强绑面 / 受开关控制」逐项归类收口，共享分支常量统一收敛于 `packages/core/feature/src/constant.ts`

结论：TypeScript 侧可用「`feature.ts` 定义点 + 两层取值 + `feature.<name>.isEnabled()` / `isDisabled()` 读取 + `apply` 首句 gate」实现，不需要编译期宏；开关只切换*附加*行为，关闭时行为与 upstream 一致，而**默认值是发行方的事**——口径为上游兼容层默认关、uitstalie 发行版默认全开（2026-12-09 用户拍板，见 02 §四）：这是本分支自己的分发，不必为兼容保守而阉割功能，改回等价 upstream 只需改 `runtimeDefault` 与 `built` 两个值。这套机制与 [2026-12-08-alpha4-接口适配.md](2026-12-08-alpha4-接口适配.md) §六 的硬性要求是同一套，`feature.ts` 是它的定义点而不是另一套机制。分类：21 个已标注文件里 13 个可干净收敛为开关，8 个结构性强绑（desktop 打包、preset 文件、生成物、门禁聚合清单），强绑项以「记录差异 + 合并时保留」代替开关。

## 1. 统一机制：两层 + 读取 API

本节与 [2026-12-08-alpha4-接口适配.md](2026-12-08-alpha4-接口适配.md) §六 是同一套机制：`feature.ts` 与「feature flag」不是两种设计，`feature.ts` 是这套机制里「名字、两层取值与默认值的唯一定义点」。

- **定义点**：`packages/core/feature/src/feature.ts`，每个 feature 一条——名字、只读层值（编译期定：`true` / `false` / 静态推导）、运行时层默认值、对应的 settings 键；可选的 `requires` 声明必须同时启用的其他 feature，`FeatureService` 在加载期拒绝依赖未启用的启用项，报错点名相关 settings 键与修复动作。一个 feature 一个名字，不在别处重复定义。
- **读取 API**：`feature.<name>.isEnabled()` / `feature.<name>.isDisabled()`（后者是 `!isEnabled()`），由 `feature` 服务（`ctx.feature`）提供：服务插件是一个 Loader 条目，它的 config 就是运行时层，settings 编辑该条目会重放它；消费方在 gate 时解析服务（`ctx.get('feature')`，包内封装成 `featureEnabled(ctx, name)`），所以这次重放不需要重启消费方。宿主侧 settings 没有跨条目订阅，桥接由服务承担。代码 gate 只走这两个方法，不直接读 `Config` 字段、不读环境变量。
- **两层**：只读层在构建期决定（ro 属性、写死、静态推导），改它要重新构建；运行时层是 settings / SP 类可变值，默认值取自 `feature.ts`，来源是 `ctx.settings`（本分支目前未用）。组合规则：

| 只读层 | 运行时层 | 结果 |
|---|---|---|
| `false` | 任意（含 `true` 与未设置） | disabled：运行时值被忽略，只读层优先 |
| `true` | `true` | enabled |
| `true` | `false` | disabled：退回 upstream 对应行为 |
| `true` | 未设置 | 取 `feature.ts` 的 `runtimeDefault`；本发行版为 `true` |

表里的 `false` 行是构建语义：只读层 `false` 的 feature 不进构建产物；若产物里出现该 feature 的模块或注册代码，属构建缺陷，不是运行期兜底。`isEnabled()` / `isDisabled()` 仍按表回答，供已被包含的代码防御。

只读层优先的理由：只读层表达「这个构建里是否包含该偏离」，代码不在构建里时运行期无法把它打开；运行时层只是构建允许范围内的偏好，不得越过只读层。反方向同理：构建关掉的偏离不会被 settings 复活。

- **裁剪**：只读层 `false` 的 feature 不进构建产物——构建期按 `feature.ts` 的只读层值选入口或排除模块，靠 tree-shaking 或模块排除，不把代码留在产物里等运行期 `return`。只读层 `true` 的 feature 才进产物，再由运行时层决定启动与否。
- **可裁剪的结构要求**：feature 代码按模块或入口隔离；总是加载的代码不得静态 import 关闭 feature 的模块（barrel / 索引导入不得把关闭的 feature 拉进产物）；feature 模块顶层无副作用，导出入口只做注册；构建期按只读层值选入口或排除模块。做不到裁剪的归强绑面——注释写明原因并登记名单。

- **gate**：`apply` 第一句用 `featureEnabled(ctx, '<name>')` 判定并提前返回，在 `ctx.effect` / `ctx.on` / `ctx.provide` / `defineTool` 之前；不注册监听器、不挂 tool face、不改 prompt 段。追加在操作内部的调用点按调用解析服务，语义相同。已注册的扩展点用 `ctx.effect()` 收集 disposer，fiber 重载时按当时的 API 结果重建。
- **强绑项**：只能在只读层或构建期决定、没有运行期 gate 的 feature（第 6 节的 8 项）走同一张名单——代码注释写「为什么做不到」并登记强绑清单；它们没有运行时层，只读层 `true` 即常驻、`false` 即整段不构建，不另开开关。
- **命名**：`feature.<name>`，日志与诊断里原样出现；名字与第 5 节的表、`feature.ts` 的联合类型一一对应，同一行为只有一个名字。

评估结论不变：TypeScript 侧不需要编译期宏——只读层是字面量或静态推导，构建期按它选入口或排除模块，`false` 的 feature 不进产物，tree-shaking 只兜漏网的静态引用、不是裁剪手段本身；运行时层的非法值在 settings 读取处 fail loud，不做运行期兜底。默认值（2026-12-09 修订）：发行版默认全开，`feature.ts` 的 `runtimeDefault` 与 base 组合的 `feature` 条目同源；等价 upstream 仍由「不组合该条目即全关」与「显式置 `false`」两条路径保证，所以测试面不变——每个 feature 两条用例（关闭等同 upstream、开启按语义断言）加一条「只读层 `false` 时运行时层打开不生效」。

## 2. 开关粒度与放置层

放置层分三档，判据是「关闭时能否让代码路径完全消失」：

- **工具面**（`tool-fs`、`tool-bash`、`fs-local`、`agent-instructions`、`ui-workspace`）：gate 在该插件 `apply` 首句，读 `feature.<name>.isEnabled()`；关闭时不注册额外 face/策略断言，upstream 路径原样执行。
- **策略面**（`sandbox-policy`、`sandbox`）：gate 在策略插件 `apply` 首句，关闭时退回 upstream 的 denylist/标准 profile；本地「软策略」块已经是独立函数，条件化成本最低。
- **强绑面**（`apps/desktop` 打包脚本与验收用例、`web-app/presets/*.patch.yml`、`permission-presets` 预设表、`scripts/run-gates.ts` 门禁清单、生成物 catalogs）：无法让差异在运行期消失，只能版本化保留 + 合并时手工核对；这类不进开关体系，进「合并差异清单」。
- **模块隔离**（跨三档的硬约束）：受 feature 控制的附加逻辑必须放在自己的模块里，关闭时不被任何总是加载的模块静态引用；不要用 barrel 把附加模块与 upstream 模块一起导出；模块顶层无副作用。做不到的归强绑面。

生成物（`docs/tool-catalog.md`、`docs/config-catalog.md`、`packages/*/README` 的生成区段）属于生成器行为：给生成器加 `--include-uitstalie` 之类选项（默认关），默认输出等同 upstream，开启时才写入本地条目。

## 3. 与 upstream 合并的关系

合并原则不变：upstream 重构以 upstream 为准，本地调用方跟改。开关解决的是「同一份代码里保留本地附加行为」的问题，不解决「两侧同时重写了同一函数」的问题——后者仍是合并时的端口工作。

可开关的本地改动（13 个）：`tool-fs` 5 个（read/write/edit/read-image/patch-plan 的软策略断言）、`fs-local` 2 个（可写根）、`sandbox` 2 个（policy 与 profile）、`tool-bash` 2 个、`agent-instructions`、`ui-workspace`、两个生成器脚本。

强绑的本地改动（8 个）：`permission-presets` 预设表、`scripts/run-gates.ts` 聚合清单、`apps/desktop` 打包脚本与打包验收用例、`experimental/liveshare` 整包、`AGENTS.md` 规范段落、`tsconfig.base.json`/`tool-fs/tsconfig.json` 路径引用、`sandbox-local` README 的 Windows ACL 段。

避免分叉语义的三条规则：开关只加不改（同一条 upstream 路径，开时在前后插入本地步骤，不替换其实现）；开与关共用同一数据结构（开关决定是否调用，不决定数据形状）；开关不参与持久化语义（session 格式、事件字段、wire 字段不因开关而变，变则走格式迁移）。

## 4. 失败模式

- **关时行为必须等同 upstream**：以 upstream 的测试套件为准，开关关闭时跑同一组用例；任何需要改 upstream 期望才能过的开关，说明它泄漏了语义，必须回退设计。
- **开时失败面**：本地附加步骤失败要按 `HarnessError` 报告并指明开关名；不允许「开着但静默降级」。
- **配置错误 fail loud**：未知开关名、非法组合在加载期报错（schema），不在运行期忽略。
- **合并漂移**：upstream 改动跨越本地附加步骤的插入点时，合并冲突即提醒差集；每次同步 upstream 后重跑「关时等同 upstream」用例。
- **测试矩阵膨胀**：开关 N 个不产生 2^N 组合，只测「全关」「单开」；多开关同时开的行为由组合用例显式覆盖，不默认全组合。

## 5. v4 设计增补草案

**落点建议**：新增一节到 `02-设计判断.md`（如 §「特性开关与差异收敛」），不新开章、不重编号；`00-索引.md` 的 02 行补一句说明。理由：开关是「设计判断」层面的取舍规则（哪些偏离要常驻、哪些要能关闭），与 02 的「设计判断」定位一致；独立成章会与 02/10 的纪律条目重复。

定义点已定为 `packages/core/feature/src/feature.ts`（见 §1），本节以下结构（目的、规则、清单、强绑、验收）是给 02 的建议；2026-12-09 已按此结构在 02 补上「四、特性开关与差异收敛」。

草案结构：

1. 目的：本地偏离 upstream 的最小化与可回退。
2. 规则：默认值随发行方（本发行版全开）、只加不改、共用数据结构、开关不进持久化、fail loud。
3. 开关清单（下表）。
4. 强绑清单（8 项）与合并时核对方式。
5. 验收：关时跑 upstream 用例；开时单开用例；只读层 `false` 时运行时打开不生效；settings 非法值用例。

开关清单（现行）：

| 开关 | 只读层 | 运行时默认 | settings 键 | 读取 | 关闭时 |
|---|---|---|---|---|---|
| `feature.softToolPolicy` | `true` | `true` | `feature.softToolPolicy` | `tool-fs` 的软策略桥接 | 与 upstream 完全一致 |
| `feature.agentInstructions` | `true` | `true` | `feature.agentInstructions` | `agent-instructions-plus` 的 `apply` 首句 | 不追加常驻上下文来源 |
| `feature.toolPairRepair` | `true` | `true` | `feature.toolPairRepair` | agent-loop 请求前工具配对修复 | 请求直接携带派生历史（upstream 行为） |
| `feature.compactionUnload` | `true` | `true` | `feature.compactionUnload` | compaction-basic 每次卸载触发时读取，覆盖结果与整轮卸载 | 不执行卸载 |
| `feature.compactionWholeTurnUnload` | `true` | `true` | `feature.compactionWholeTurnUnload` | compaction-basic 的整轮卸载层；`requires: compactionUnload, workspaceDecisionSeam`，非法组合加载期拒绝 | 整轮保持完整，普通工具结果仍可卸载 |
| `feature.signalDiscipline` | `true` | `true` | `feature.signalDiscipline` | system-prompt 的 hard-boundary 与 signal-discipline 段 | 只保留 identity 与 persona 段 |
| `feature.workspaceRole` | `true` | `true` | `feature.workspaceRole` | session-controller 的 Workspace 角色解析与 commander 默认预设、workspace-controller 的角色投影 | 不解析 Workspace 角色，投影一律为 `agent` |
| `feature.subagentPresetDefault` | `true` | `true` | `feature.subagentPresetDefault` | tool-subagent 中未配置的独立 spawn 子级默认 `subagent-slim` | 继承父预设 |
| `feature.headlessPolicy` | `true` | `true` | `feature.headlessPolicy` | headless 的 `--policy` 开关与配置字段 | 恢复 `--permission-mode` 与 permissionPresets 路径 |
| `feature.alwaysVisibleTools` | `true` | `true` | `feature.alwaysVisibleTools` | preset 的 `tool-face` 追加始终可见基线 | 只保留 allow 列表 |
| `feature.workspaceDecisionSeam` | `true` | `true` | `feature.workspaceDecisionSeam` | 委派 Agent 的决策记录与关闭轮次卸载的决策账本查询 | 不记录派发决策，整轮卸载同时要求关闭 |
| `feature.workspaceDispatchRelations` | `true` | `true` | `feature.workspaceDispatchRelations` | 跨 Workspace 会话读取的派发关系授权 | 不做派发关系授权 |
| `feature.workspaceStorageMirror` | `true` | `true` | `feature.workspaceStorageMirror` | per-domain 存储镜像 | 不执行已注册的镜像 |
| `feature.providerDeveloperInstructions` | `true` | `true` | `feature.providerDeveloperInstructions` | 不支持工具更新的路由上的非工具 developer 指令 | 丢弃非工具 developer 指令 |
| `feature.systemReminderFence` | `true` | `true` | `feature.systemReminderFence` | 运行时上下文的 system-reminder 定界符转义 | 不转义定界符 |

「只读层」列写的是本分支构建；upstream 构建里同一项为 `false`，对应代码整段不存在。上表的运行时默认在 2026-12-09 由 `false` 全部改为 `true`（本发行版全开）；当前树上表 15 个开关都有真实消费点，`writableRoots`、`sandboxSoftPolicy`、`bashGuards`、`workspaceSlots` 四个零读取空壳已在 2026-12-27 删除，`sessionIndexStatus` 与 `sessionSearchDefaultBundle` 也已删除——偏差对账见 [02-设计判断.md](02-设计判断.md) 与 [2026-12-18-差距复查.md](2026-12-18-差距复查.md) 的已关闭项。

## 6. 已标注 21 个文件的开关可行性归类

可干净收敛（13）：`packages/fs/tool-fs/src/{read,write,edit,read-image}.ts`、`packages/fs/tool-fs/src/patch/plan.ts`、`packages/fs/fs-local/src/{fsio,index}.ts`、`packages/sandbox/sandbox-policy/src/index.ts`、`packages/sandbox/sandbox/src/index.ts`、`packages/shell/tool-bash/src/{index,background}.ts`、`packages/context/agent-instructions/src/index.ts`、`packages/client/ui-workspace/src/client/index.ts`、`scripts/gen-tool-catalog.ts`、`scripts/gen-cordis-catalog.ts`。

结构性强绑（8）：`packages/interaction/permission-presets/src/index.ts`（预设表与 CLI 档位绑定）、`scripts/run-gates.ts`（门禁聚合固定清单）、`apps/desktop/scripts/runtime-patch-policy.ts`、`apps/desktop/tests/pack-local-packages.spec.ts`（打包流程与验收）、`packages/experimental/liveshare/src/endpoint-classification.ts`（整包本地新增）、`AGENTS.md`（规范文本）、`packages/sandbox/sandbox-local/README.md` 与 `.zh.md`（Windows ACL 文档段）、`tsconfig.base.json` 与 `packages/fs/tool-fs/tsconfig.json`（构建路径引用）。

## 7. 实施建议

先做有独立 policy/注入函数的开关（`softToolPolicy`、`agentInstructions`）；`writableRoots`、`sandboxSoftPolicy`、`bashGuards`、`workspaceSlots` 在没有消费方时已删除，不再保留零读取入口。生成器开关次之；强绑 8 项只在合并记录里维护差异，不做开关化，避免把打包与预设表改成分叉结构。

## 8. 待决

1. 已定：命名统一为 `feature.<name>`，名字与 `feature.ts` 的联合类型一一对应；读取只经 `feature.<name>.isEnabled()` / `isDisabled()`，不存在 `Config` 字段这一层，也不再另立一套开关名。
2. `permission-presets` 是否也要拆成「upstream 档位 + 本地附加档位」两段数据，从而具备开关可能。
3. 部署级开关（G5 的 `DSH_WORKSPACE_STORAGE`，`packages/uitstalie/workspace-tools/src/workspace-storage-dual.ts:47`）如何进两层模型：它读一次环境变量、改动要重启、值是 `legacy | dual | unified` 而非布尔，所以两层都不完全贴合——只读层要求重新构建，运行时层要求运行期可变。归法二选一：收编进 `feature.ts` 的只读层（部署期决定、改需重启，按静态推导登记），或记为唯一例外并在注释写明理由；不放进运行时层。定之前按例外记，不让它变成第二套开关。
