# 特性开关（feature flag）控制：评估与设计草案（2026-12-05）

结论：TypeScript 侧可用「Config 布尔字段 + `apply` 内条件注册」实现，不需要编译期宏；开关只切换*附加*行为，默认全部关闭，关闭时行为与 upstream 一致。分类：21 个已标注文件里 13 个可干净收敛为开关，8 个结构性强绑（desktop 打包、preset 文件、生成物、门禁聚合清单），强绑项以「记录差异 + 合并时保留」代替开关。

## 1. TS 可行性与机制

开关的载体是插件的 validated `Config` 字段（`import type { Config } from './config.ts'` 由 schema 校验），不是环境变量或全局常量；env 只用于部署默认值的入口（`cordis.yml` 里写 `softPolicy: true`），读点永远在插件内部。

条件注册用 `apply(ctx, config)` 里的普通分支：关闭时直接不注册监听器、不挂 tool face、不改 prompt 段；已经注册的扩展点用 `ctx.effect()` 收集 disposer，开关在 fiber 重载时自然生效。

类型窄化用可辨识联合而不是布尔散落：`{ softPolicy: false } | { softPolicy: true; policy: PolicyConfig }` 使「开着却没给策略」在编译期就被拒绝；校验失败的配置在加载期报错（`Config` schema 的 `required`/`oneOf`），不进入运行期兜底。

默认关闭是硬性要求：所有开关字段的 schema 默认值均为 `false`/缺省分支，`Config` 的 JSDoc 写明「默认关闭等价 upstream」。

测试面：每个开关至少两条用例——关闭时行为快照等同 upstream（可用现有 upstream 用例直接跑），开启时按开关语义断言；再补一条「配置缺失/非法值 fail loud」。

读点命名：统一前缀 `feature.<name>`（如 `feature.softToolPolicy`），在日志与诊断里原样出现；开关名与开关清单（第 6 节表格）一一对应，避免同一行为出现两个名字。

## 2. 开关粒度与放置层

放置层分三档，判据是「关闭时能否让代码路径完全消失」：

- **工具面**（`tool-fs`、`tool-bash`、`fs-local`、`agent-instructions`、`ui-workspace`）：开关放在各自插件的 `Config`，关闭时不注册额外 face/策略断言，upstream 路径原样执行。
- **策略面**（`sandbox-policy`、`sandbox`）：开关放在策略插件的 `Config`，关闭时退回 upstream 的 denylist/标准 profile；本地「软策略」块已经是独立函数，条件化成本最低。
- **强绑面**（`apps/desktop` 打包脚本与验收用例、`web-app/presets/*.patch.yml`、`permission-presets` 预设表、`scripts/run-gates.ts` 门禁清单、生成物 catalogs）：无法让差异在运行期消失，只能版本化保留 + 合并时手工核对；这类不进开关体系，进「合并差异清单」。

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

草案结构：

1. 目的：本地偏离 upstream 的最小化与可回退。
2. 规则：默认关闭、只加不改、共用数据结构、开关不进持久化、fail loud。
3. 开关清单（下表）。
4. 强绑清单（8 项）与合并时核对方式。
5. 验收：关时跑 upstream 用例；开时单开用例；配置非法值用例；`verify-config-catalog` 收录新字段。

开关清单（初版）：

| 开关 | 默认 | 读点 | 所有者 | 关闭时 |
|---|---|---|---|---|
| `feature.softToolPolicy` | `false` | `tool-fs`、`fs-local` 的 policy 断言 | 对应插件 `Config` | 与 upstream 完全一致 |
| `feature.writableRoots` | `false` | `fs-local` 的写入根判断 | `fs-local` `Config` | 只读 upstream 行为 |
| `feature.sandboxSoftPolicy` | `false` | `sandbox-policy`、`sandbox` | 策略插件 `Config` | 用 upstream denylist |
| `feature.bashGuards` | `false` | `tool-bash` 的守护与后台任务 | `tool-bash` `Config` | 只用 upstream 路径 |
| `feature.agentInstructions` | `false` | `agent-instructions` 的注入 | 插件 `Config` | 无注入 |
| `feature.workspaceSlots` | `false` | `ui-workspace` 的逐工作区 slot | client 插件 `Config` | 与 upstream 布局一致 |
| `feature.catalogEntries` | `false` | 生成器（catalog 生成脚本） | 脚本参数 | 输出等同 upstream |

## 6. 已标注 21 个文件的开关可行性归类

可干净收敛（13）：`packages/fs/tool-fs/src/{read,write,edit,read-image}.ts`、`packages/fs/tool-fs/src/patch/plan.ts`、`packages/fs/fs-local/src/{fsio,index}.ts`、`packages/sandbox/sandbox-policy/src/index.ts`、`packages/sandbox/sandbox/src/index.ts`、`packages/shell/tool-bash/src/{index,background}.ts`、`packages/context/agent-instructions/src/index.ts`、`packages/client/ui-workspace/src/client/index.ts`、`scripts/gen-tool-catalog.ts`、`scripts/gen-cordis-catalog.ts`。

结构性强绑（8）：`packages/interaction/permission-presets/src/index.ts`（预设表与 CLI 档位绑定）、`scripts/run-gates.ts`（门禁聚合固定清单）、`apps/desktop/scripts/runtime-patch-policy.ts`、`apps/desktop/tests/pack-local-packages.spec.ts`（打包流程与验收）、`packages/experimental/liveshare/src/endpoint-classification.ts`（整包本地新增）、`AGENTS.md`（规范文本）、`packages/sandbox/sandbox-local/README.md` 与 `.zh.md`（Windows ACL 文档段）、`tsconfig.base.json` 与 `packages/fs/tool-fs/tsconfig.json`（构建路径引用）。

## 7. 实施建议

先做 5 个成本最低的开关（`softToolPolicy`、`sandboxSoftPolicy`、`bashGuards`、`agentInstructions`、`workspaceSlots`），它们都有独立的 policy/注入函数，条件化无需改数据流；生成器开关次之；强绑 8 项只在合并记录里维护差异，不做开关化，避免把打包与预设表改成分叉结构。

## 8. 待决

1. 开关命名前缀是否统一为 `feature.*`，还是按插件局部命名（`softPolicy`）。
2. `permission-presets` 是否也要拆成「upstream 档位 + 本地附加档位」两段数据，从而具备开关可能。
3. 生成器开关是否进 `cordis.yml`（部署可配）还是只做脚本参数（构建期确定）。
