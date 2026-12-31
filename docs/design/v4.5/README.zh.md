# v4.5 设计

[English](README.md) | 中文

> 2026-12-31（FWK refresh 设计重写，交付设计已批准并实现）：[FWK refresh 工具设计](fwk-refresh-design.zh.md) 取代 [以工具为中心的 FWK 重设计](fwk-tool-first.zh.md) 与 [refresh project_overview 子命令](refresh-project-overview.zh.md)，并整体作废 [refresh state.json](refresh-state-json.zh.md)。`refresh` 只做只读校验：`list` 列出校验项，`help` 说明校验项，校验项调用只返回 `status`（`ok` 或 `needs_changes`）与 `message`，不读写 `.dsh/state.json`，不保存状态；`project_overview` 检查 `AGENTS.md` 与 `.dsh/workspace/index.md` 并探测索引链接目标是否存在。`workspace_index`、`manage_rules`、`manage_skills`、`agent-instructions-plus` 的规则注入、`refresh-core` 与旧 `refresh` 的退场含义随之退场；`refresh_global` 保持全局记忆范围，`doctor` 仍是宿主只读诊断。实现位于 `packages/uitstalie/refresh`；旧三篇保留为历史记录。

> 2026-12-31（历史记录，已被 [FWK refresh 工具设计](fwk-refresh-design.zh.md) 取代；FWK 设计拆分；第一片已实现）：用户要求按子命令拆分 FWK 设计，并澄清设计只约定文档协作规则与位置：Agent 用常规工作区文件工具自己写 `AGENTS.md` 与 `.dsh/workspace/index.md`，写完后运行 `refresh project_overview` 校验，`project_overview` 只校验，绝不生成、写入、更新、归档、删除或修改文档。[以工具为中心的 FWK 重设计](fwk-tool-first.zh.md) 是总命令与路由外壳设计：`refresh` 只提供 `list`（子维护项、总数、所有者、说明）与 `help`（子项参数与说明），子插件自行定义子项参数、写作规范、校验逻辑与子项操作。[refresh project_overview 子命令](refresh-project-overview.zh.md) 设计对 `AGENTS.md` 与 `.dsh/workspace/index.md` 的纯校验，包括只报告诊断而不写入的机械格式 lint 脚本；[refresh state.json](refresh-state-json.zh.md) 设计 `.dsh/state.json` 中按子命令的 `sha256` 条目，纯校验子项仅在校验通过且覆盖范围不同时更新。只有原生对 `AGENTS.md` 的加载是自动的；规则是普通工作区文档，由只被 `AGENTS.md` 引用的 `.dsh/workspace/index.md` 管理，FWK 绝不把规则或文档注入每次请求。第一片实现已在源码与 `origin/cli-desktop`：`refresh` 总命令外壳（`list`/`help`/路由与 `ctx.refresh`）、带 P1-P9 lint 的纯校验 `project_overview` 子项，以及 `.dsh/state.json` 按子命令条目。其他所有者子项、规则迁移、旧工具退场与真实工作区试用仍未实施。较早的 FWK 设计记录仍是当前实现和历史材料。

> 状态（2026-12-27）：自研插件外置、通用贡献组织者与只读 doctor、refresh/refresh_global、隐藏 Goal 命令与工具均已实施，相关决策已冻结或已记录，没有开放的设计问题。派发控制与全局总览已在源码及 `origin/cli-desktop` 中实现并有离线测试覆盖；最终的隔离场景重放与完成通知噪音观察尚未执行，需授权后进行。当前安装的 Windows 构建包含插件外置、doctor、writing-lint 与 refresh/refresh_global，不包含隐藏 Goal 或派发控制。三项优化项并未全部关闭：旧会话首开卸载策略与意图检查工具必要性仍待评估；独立 writing-lint 插件已交付并安装，每次 lint 成功结果都会交付 `prompt_only` 规则且不设硬门禁，但写作规范与检索优化项整体仍未关闭（确认记录账本、面向读者固定引导段与 `.doc`/`.pdf` 转换仍未实现或未决定，规则仍以中文为主）。原子动作审计的 P1 已全部修复或撤回；保留的 P2/P3 是待用户审阅与选择的改进方向，尚未批准、尚未实施。｜历史：2026-12-20 用户指示将 v4.5 作为下一个大迭代目标；2026-12-21 外置设计定稿；2026-12-22 最终确认与归属决策冻结；2026-12-23 分组增补将 `uitstalie-dsh` 并入 `uitstalie-fwk-core`，自研插件外置完成八个 bundle、将工作区存储路由与镜像拆为内置组件并移除 `common-view`；2026-12-24 原子动作审查完成，报告见 [插件原子动作审查报告](plugin-atomic-action-audit.zh.md)。

> 2026-12-26：用户架构决定把 `@deepseek-ai/dsh-uitstalie-fwk-core` 作为提供 prompt 接口点的底层插件，其他所有自研插件都依赖它。其余七个 bundle 都声明对 FWK core 的 `dsh.bundle.requires`，Web/Desktop 默认列表以 FWK core 开头；`dafeiyu` 拥有宿主层中立 `name` 兜底与按 agent 的 `promptVariables` 接口点，personality 通过该接口点贡献配置名或缺省名，使含 `{{name}}` 的模板在 personality 停用、卸载或重载期间仍可组装。实现与测试位于源码和 `origin/cli-desktop`；设计见 [自研插件外置为可安装 bundle](uitstalie-plugin-externalization.zh.md) 与 [通用贡献组织者与只读 doctor 诊断](contribution-organizer-and-doctor.zh.md)。

> 2026-12-24（状态同步于 2026-12-26）：用户决定并已实施通用贡献组织者与只读 doctor 诊断：删除能力列表与通用能力门，`dafeiyu` 只提供通用贡献接口，各功能主开关走所属插件自己的逻辑或设置，doctor 提供 `doctor` 工具与 `/doctor` 命令两个同源只读入口；审计报告 P1 第一条随之撤回，涉及能力门或开关的后续改进方向不再适用。该实现已进入源码与 `origin/cli-desktop`，包含在当前安装的 Windows 构建中，没有开放的设计问题。设计见 [通用贡献组织者与只读 doctor 诊断](contribution-organizer-and-doctor.zh.md)。

> 2026-12-24（状态同步于 2026-12-26）：用户批准并已实现为 V4.5 FWK 新增知识 refresh 与全局记忆 refresh：`refresh` 只让调用者所在工作区的过期知识退场，`refresh_global` 只处理全局记忆，两者都先只读 scan、提出待审候选，再显式 apply。terms 逐词条退场，`refresh_global` 与现有 memory 工具调用者范围相同（根 agent，子 agent 不可用），没有待决事项。实现已进入源码与 `origin/cli-desktop`，并包含在当前安装的 Windows 构建中。文档见 [知识 refresh 与全局记忆 refresh_global](knowledge-refresh-and-refresh-global.zh.md)。

> 2026-12-25（状态同步于 2026-12-26）：用户方向是 dev 需要改进调度能力与大局观。开放点 a–f 按推荐确认；g 按用户「现状就挺好」保留 2026-12-24 审计现状。实现代码与离线测试覆盖已进入源码和 `origin/cli-desktop`，没有待定的产品决策。最终的隔离场景重放与完成通知噪音观察尚未执行，需授权后进行。当前安装的 Windows 构建不包含该实现。文档见[派发控制与全局总览](dispatch-control-and-overview.zh.md)。

> 2026-12-26（调研登记）：已登记打包 smoke `/desktop-smoke-install` 120 秒超时插桩调研：调研/诊断已完成，仅取证；无代码、超时阈值或交付产物改动；待决定事项未批准；附带缺陷待用户决定。调查完成不表示产品修复或验收通过。文档见[打包 smoke `/desktop-smoke-install` 120 秒超时插桩调研](packaged-smoke-install-timeout-investigation.zh.md)。

> 2026-12-28（设计登记）：已登记 code_lint 规则与工具设计，统一承载代码规范，范围为编译器、类型检查、格式化、现有 linter 与测试覆盖不到的架构及演化纪律；当前仅为设计，未实现工具、插件或规则代码，规则与分期待评审。文档见 [code_lint 规则与工具](code-lint-rules-and-tool.zh.md)。

> 2026-12-31（设计已决定，待实现）：something bite me 插件设计已定：`bite_report` 工具由模型自愿记录冲突、模糊点、过度思考、意外发现与阻塞，登记调用会话、工作区或 `no_workspace`、五类机器枚举（已更正 `overthinking`，意外发现为 `accident_finding`）、trim 后说明、可选纯文本证据与 schema 版本，写入唯一权威 SQLite 数据库 `$DSH_HOME/data/tool-bite-report/bite-reports.sqlite`，默认全部保留。用户最新决定：不做查询或导出界面，只新增 AI 可调用的只读导出工具 `bite_export`（同一功能包、同一 SQLite 库、不写文件不改库、返回包含全部字段的规范 JSON 与模型可见文本），turn 收尾提醒改为引导用户直接让 AI 导出查看，不再引导用户使用 SQLite 查看器。自研 bundle `@deepseek-ai/dsh-uitstalie-bite-report` 随预置 tarball 集合分发并在 Web/Desktop 默认安装；Web/Desktop 客户端在 `turn/end` 用 toast 提醒用户。本次未实施、未改产品代码或安装构建。文档见 [something bite me 插件设计](something-bite-me-design.zh.md)。

## 优化项

转到 v4.5 评估的事项。除非条目的状态已记录交付结果，在此登记既不改 v4 结论，也不改当前工具面或已安装构建。

### 意图检查工具的必要性

- 状态：待评估｜2026-12-19｜两工具保持原样挂载，本轮不移除。工作区意图卡退役针对 `workspace_intents`，不影响 `intent_check` 与 `intent_heuristic`。
- 待评估：`intent_check` 与 `intent_heuristic` 是否有必要保留，依据其声明成本与实际使用判断。
- 实测依据（2026-12-19）：super 会话 77 轮次、404 次工具调用中，`intent_check` 调用 1 次、`intent_heuristic` 调用 0 次；写本项时复读会话日志为 79 轮次、416 次工具调用，两项计数不变。`$DSH_HOME/data/agent-loop/intent-heuristics.json` 不存在，没有已学习条目。两个工具声明约 672 token（`intent_heuristic` 486、`intent_check` 186），约占 commander ~9,040 token 工具面的 7%（2026-12-20 bcc 后计数；此前 ~9,596 为 bcc 前旧值）。
- 耦合关系：除 `intent_heuristic` 自身的管理动作外，其条目只被 `intent_check` 读取。将来移除宜成对移除两个工具，并保留静态的提问纪律提示段。
- 决定：2026-12-19 用户决定，意图工具先保留，本轮不移除；把「意图检查工具的必要性」登记为 v4.5 优化项待评估。
- 与 v4 的关系：v4 当前差距计数为高 0 / 中 0 / 低 2 共 2 项开放（低 12 延后到最终阶段再跑）；本项不改变该计数。登记本项时的高 1 / 中 6 / 低 5 共 12 项是历史记录（此后中优先第 1 项关闭、高优先 01 转 v4.5、M2/M3 关闭、M4 转 v4.5、M5 drop、M6 取消）。

### 写作规范与检索（独立 lint 插件）

- 状态：部分交付，优化项整体未关闭｜2026-12-26｜独立 writing-lint 插件已交付并包含在当前安装的 Windows 构建中；每次成功的 `writing_lint` 结果都会逐字交付 `prompt_only` 规则，用户已决定不设交付硬门禁。确认记录账本、面向读者固定引导段与 `.doc`/`.pdf` 转换仍未实现或未决定，规则仍以中文为主。写作规范与检索优化项整体未关闭。
- 决定：2026-12-19 用户决定，把写作规范与检索剩余项转到 v4.5，做成独立插件，提供整个 lint 工具与方法，不依赖其他插件或组件。
- 一并转来的范围：`prompt_only` 两条（先写英文成稿再翻译、代号首现解释）、确认记录一行账本、面向读者固定引导段、规则以中文为主、`.doc`/`.pdf` 转换、无运行时硬阻断。
- 与 v4 的关系：本项不再计为 v4 开放中优缺口；v4 现为高 0 / 中 0 / 低 2 共 2 项开放（低 12 延后到最终阶段再跑）。

## 设计评估

### 自研插件外置为可安装 bundle

- 状态：已实施，决策冻结｜2026-12-23；状态同步于 2026-12-26｜实施完成：models、合并后的 FWK core、token-calculator、home-backup、memory、personality、writing-lint 与 workspace 八个自研 bundle 已实现，工作区存储路由与镜像已拆为内置组件，common-view 已移除。实现已进入源码与 `origin/cli-desktop`，八个 bundle 已安装到当前 Windows profile，并包含在当前安装的 Windows 构建中；没有开放的设计问题。原子动作审查已于 2026-12-24 完成，报告见 [插件原子动作审查报告](plugin-atomic-action-audit.zh.md)；三项优化项并未全部关闭，见上文各条目。2026-12-23 增补：原 `uitstalie-fwk-core` 与原 `uitstalie-dsh` 合并为一个 FWK bundle（工作名沿用 `uitstalie-fwk-core`），只在 bundle/插件页层合并，内部包仍各自保留；最后决策仍移除 `common-view`，并把 `persona-card` 先并入 personality 插件。
- 方向：2026-12-21 用户决定，自研 uitstalie 插件（personality、memory、dafeiyu、workspace-tools 等）从内置 bundle 拆出，成为普通可安装、可卸载插件，设置随插件页；官方内置插件保持不变。
- 决策：2026-12-21 用户决定包括连接器式目录安装；默认开启并允许插件依赖；拆成 FWK 与大肥鱼两部分；保留内置的功能开关与需修改源码的部分；所有设置放到插件页面；卸载时显示清理方案；workspace-tools 移除保护看情况；版本跟随 DSH 源码、不单独发布；`tool-writing-lint` 独立插件。2026-12-22 最终确认：按主题重组插件（models 合并 `llm-plus` 与 `models-dev`；`.dsh`、memory、personality、workspace 与 super agent 相关分别放一起；审查 common-view 与可删除项），跟 DSH 源码一起打包，清理默认保留并提供可见的可选删除，接受 `dsh.bundle.requires` 与依赖感知的安装、启用、停用、移除，默认启用仅限 Web 与 Desktop profile。2026-12-22 的最后 2 项决策移除 `common-view`，并把 `persona-card` 先并入 personality 插件。2026-12-23 增补：原 `uitstalie-fwk-core`（dafeiyu、ui-dafeiyu、system-environment）与原 `uitstalie-dsh`（store-atom、tool-dsh-store、ui-tool-dsh-store、agent-instructions-plus）合并为一个 FWK bundle，工作名沿用 `uitstalie-fwk-core`；合并只在 bundle 与插件页层，内部包仍各自保留，不再有独立的 `uitstalie-dsh` bundle、插件页或依赖边。
- 文档：[自研插件外置为可安装 bundle](uitstalie-plugin-externalization.zh.md)。文档记录最终分组、common-view 与删除证据、DSH 源码打包及安装/卸载解析、依赖约定、清理、风险与阶段计划。

### 通用贡献组织者与只读 doctor 诊断

- 状态：已实施；包含在当前安装的 Windows 构建中；无开放设计问题｜2026-12-24｜用户决定删除能力列表与通用能力门，改由各插件自管开关，并新增同源只读 doctor 双入口。
- 决定：`fwk/dafeiyu` 只接收与装配通用贡献（提示词段、工具、agent/turn 钩子、释放、作用域），不持有功能门、功能配置、显示元数据或具体功能规则；Plugins 页插件行是唯一主启用入口，persona 默认关闭语义由 `persona-card` 行自己的 `enabled` 配置与设置页控制，director 保持默认行为；FWK core 页只保留 `.dsh` 设置与规则浏览；doctor 核心由 FWK core 装配，`doctor` 工具与 `/doctor` 命令共用同一份只读结构化报告；旧 `dafeiyu.capabilities` 配置不阻断启动、不再生效，并由启动日志与 doctor 报告陈旧键名。
- 文档：[通用贡献组织者与只读 doctor 诊断](contribution-organizer-and-doctor.zh.md)。审计报告 P1 第一条已标注撤回；其余 P1 后续已全部修复或撤回，保留的 P2/P3 是待用户审阅与选择的改进方向，尚未批准、尚未实施。

### 知识 refresh 与全局记忆 refresh_global

- 状态：已实施（用户批准）｜2026-12-24；状态同步于 2026-12-26｜实现已进入源码与 `origin/cli-desktop`，并包含在当前安装的 Windows 构建中。terms 逐词条退场，`refresh_global` 与现有 memory 工具调用者范围相同（根 agent，子 agent 不可用）；没有待决事项。
- 决定：V4.5 FWK 在只读 doctor 之外为调用者所在工作区新增 `refresh`，并为 `$DSH_HOME/memory` 新增单独的 `refresh_global`；清理先只读列出候选与证据，只有显式 apply 选中的候选才写入；不新增自动清理或确认卡片系统。规则、技能、术语与活动全局记忆条目的来源校验和条件领域写入已实现；先归档后退场保留人工恢复能力。
- 文档：[知识 refresh 与全局记忆 refresh_global](knowledge-refresh-and-refresh-global.zh.md)。文档记录已实现的范围、证据强度、工具协议、已落定决定、验证与实现记录。

### 隐藏 Goal 命令与模型工具

- 状态：已实施｜2026-12-25｜已在源码与 `origin/cli-desktop` 中实施；当前安装的 Windows 构建早于该改动，不包含它。没有待决事项。
- 决定：在每个随附组合挂载点禁用 `command-goal` 与 `tool-goal` 两行，隐藏内置 `/goal` 命令及 `get_goal`、`create_goal`、`update_goal` 模型工具；保留 Goal 服务、`goal-round-driver`、GoalBar/UI、上游代码、包与已有 Goal 数据不变。无需修改 profile；这种隐藏是组合选择，不是对 Goal 服务或自定义插件的权限规则。
- 文档：[隐藏 Goal 命令与模型工具](hide-goal-command-and-tools.zh.md)。文档列出所有命令与工具暴露点、受影响的 profile 与 preset、行禁用机制、保留的 Goal 行为、风险与已记录的验证结果。

### 派发控制与全局总览

- 状态：已实施｜2026-12-25；状态同步于 2026-12-26｜开放点 a–f 按推荐确认；g 保留 2026-12-24 审计现状；没有待定的产品决策。实现代码与离线测试覆盖已进入源码和 `origin/cli-desktop`。最终的隔离场景重放与完成通知噪音观察尚未执行，需授权后进行；当前安装的 Windows 构建不包含该实现。
- 方向：2026-12-25 用户指示，调度能力与大局观已经变差，dev 需要改进。
- 范围：每个工作区根一个派发级写预留、跨注册工作区的只读总览，以及监督纪律。草案记录与逐调用写租约、完成通知、记忆范围、2026-12-24 审计现状以及与 `.dsh` 工作区索引和工作区记录边界的关系；开放点 a–f 已由用户确认，g 保留审计现状。
- 文档：[派发控制与全局总览](dispatch-control-and-overview.zh.md)。文档记录问题与证据、写预留、全局总览、监督纪律、已落定的开放点、验证现状与剩余验证。

### workspace-file 与 workspace-taskmanager 拆分

- 状态：仅设计，未实现｜2026-12-31｜已记录用户决定的两插件方案：`workspace-file` 拥有 `.dsh/project(s)` 文件域，`workspace-taskmanager` 负责任务管理、会话间传输与通用资源写租约。代码仍在 `workspace-tools`，安装版不变；包 ID、默认启用、投递语义与 TTL 取值待用户审阅。
- 方向：2026-12-31 用户指示指出消息要么一口气涌入、要么沉默很久，且写锁频繁 stale，并决定把 `workspace` 拆为两个具名插件：管理 `.dsh/project(s)` 文件的 `workspace-file`，以及负责任务管理、会话间传输与通用资源写租约的 `workspace-taskmanager`。
- 范围：`workspace-file` 拥有 `.dsh/projects/index.md`、项目结构文件、AGENTS 指针、terms/decisions/state/outputs 记录或投影、索引刷新、文档布局、`workspace_records` 与 `workspace_index`；`workspace-taskmanager` 拥有任务、回执、幂等、产物引用、持久收件箱、最终与进度通道、完成通知、通用资源租约、`workspace_tasks*`、`workspace_message*`、`workspace_overview` 与会话控制/派发适配器。两个插件没有依赖边，可独立启停；同时存在时只读拼合任务/租约/投递/产物投影，旧的 `uitstalie-workspace` bundle 只作为过渡元 bundle 或门面。设计还修正了 PTC 回报投递失败：`run_code` 属于写类，任务终态释放使调用方绑定陈旧时，它会在 exempt 的 `workspace_message_send` 运行前拒绝整个程序；最终回报、任务回执与控制确认因此需要可在调用方写租约与写类外层工具之外调用的投递路径。
- 文档：[workspace-file 与 workspace-taskmanager：任务、消息与写租约设计](coordination-runtime-decoupling.zh.md)。文档记录当前源码证据与故障链、所有权、资源租约、任务与消息设计、故障矩阵、分阶段迁移、测试与待用户决定项。

### code_lint 规则与工具

- 状态：仅设计，未实现｜2026-12-28｜当前不存在 `code_lint` 工具、插件、规则、适配器、CLI 或 CI 集成；本文记录规则、工具与 CLI/CI 架构、工作流与分期，待评审。
- 方向：2026-12-28 用户指示为 v4.5 增加 `code_lint` 设计，统一承载代码规范，并把“补丁套补丁”视为一类代码不规范。
- 范围：统一承载编译器、类型检查、格式化、现有 linter、重复度检查与测试抓不到的架构及演化纪律；`writing_lint` 继续负责非代码文档。确定性违规与语义线索分开，发现携带证据，未覆盖的检查显式报告而不是静默通过。
- 文档：[code_lint 规则与工具](code-lint-rules-and-tool.zh.md)。文档记录规则分组与稳定 ID、规则元数据与唯一权威、工具与共享引擎架构、输出与阻断语义、工作流与治理，以及分阶段 MVP。

### FWK refresh 工具设计

- 状态：v4.5 交付设计，已批准实施，已在 `packages/uitstalie/refresh` 实现｜2026-12-31｜取代 [以工具为中心的 FWK 重设计](fwk-tool-first.zh.md) 与 [refresh project_overview 子命令](refresh-project-overview.zh.md)，并整体作废 [refresh state.json](refresh-state-json.zh.md)。
- 范围：`refresh` 只做只读校验，不保存状态；`list` 列出校验项，`help` 说明校验项，校验项调用只返回 `status`（`ok` 或 `needs_changes`）与 `message`；`project_overview` 检查 `AGENTS.md` 与 `.dsh/workspace/index.md` 并探测索引中的本地链接目标是否存在。`workspace_index`、`manage_rules`、`manage_skills`、`agent-instructions-plus` 的规则注入、`refresh-core` 与旧 `refresh` 的退场含义退场；`refresh_global` 与 `doctor` 的范围见设计。
- 文档：[FWK refresh 工具设计](fwk-refresh-design.zh.md)。文档记录职责、调用、返回契约、校验项注册契约、`project_overview`、写作规范、删掉的机制、相关工具与历史内核的去留、实现与文档影响以及和旧设计的关系。

### 以工具为中心的 FWK 重设计

- 状态：已被取代（保留为历史记录）｜2026-12-31｜由 [FWK refresh 工具设计](fwk-refresh-design.zh.md) 取代；第一片实现已在源码中按只读校验设计替换。
- 工具面：模型只看到一个 `refresh` 工具，它作为总命令与路由外壳只提供 `list`（子维护项、总数、所有者、说明）与 `help`（子项参数与说明）。子插件定义每个子项的参数、写作规范、校验逻辑与子项操作；`refresh` 路由调用并返回子项结果。Agent 用常规文件工具写文档并经拥有它的子项校验；`project_overview` 只校验且不写任何文档。指南、索引、文档、规则、目录和诊断都留在内部。
- 所有者子插件：其他子插件向 FWK 拥有的 `refresh` 工具注册子维护项，定义子项名、所有者、说明、参数、拥有的文件、写作规范、校验逻辑与操作。所有者卸载或失败时，其现有文件与状态条目保持原样。
- 替换关系：规则是 `.dsh/workspace/docs/` 下的普通工作区文档，由只被 `AGENTS.md` 引用、从不自动注入的 `.dsh/workspace/index.md` 管理。只有原生对 `AGENTS.md` 的加载是自动的。`workspace_index`、`manage_rules`、`manage_skills`、旧 `refresh` 的退场含义、其共享 `refresh-core` 内核、`refresh_global`、`agent-instructions-plus` 的规则注入、`doctor` 作为 FWK 模型工具的用法，以及 `.dsh/fwk-state.json`，都按设计被取代或退场。状态文件的原子写、短暂串行与按子命令的 `.dsh/state.json` 条目只在子项需要时存在。
- 文档：[以工具为中心的 FWK 重设计](fwk-tool-first.zh.md)，内置子项见 [refresh project_overview 子命令](refresh-project-overview.zh.md)，状态文件见 [refresh state.json](refresh-state-json.zh.md)。文档记录总命令外壳、所有者子插件贡献约定、提示词措辞、完整的当前到目标替换表、最小机制、典型流程，以及随代码更新文档的实施顺序。

### refresh project_overview 子命令

- 状态：已被取代（保留为历史记录）｜2026-12-31｜由 [FWK refresh 工具设计](fwk-refresh-design.zh.md) 的 `project_overview` 一节取代；源码中的替换实现只返回 `status`/`message`，不再读写 `.dsh/state.json`。
- 范围：子项无参数；读取并校验 Agent 写好的 `AGENTS.md` 与 `.dsh/workspace/index.md`；绝不生成、写入、更新、归档、删除或修改文档；此前的内容与组织规则保留为 Agent 写作规范；确定性机械格式 lint 脚本（`P1`–`P9`）返回规则 ID、路径、行号、消息与修正诊断且不写入；缺失文件、格式违规与待修正内容均为校验失败；`project_overview` 状态条目仅在校验通过且覆盖范围不同时更新；假设待用户决定。
- 文档：[refresh project_overview 子命令](refresh-project-overview.zh.md)。

### refresh state.json

- 状态：已作废（保留为历史记录）｜2026-12-31｜按 [FWK refresh 工具设计](fwk-refresh-design.zh.md) 整体作废；`.dsh/state.json` 的状态读写不再属于 `refresh`。
- 范围：文件位置与 JSON 结构、按子命令的条目、`project_overview` 覆盖范围与计算、读取、比较与更新时机、外部修改检测，以及未变化不写盘；纯校验子项仅在校验通过且覆盖范围不同时创建或更新自己的条目，校验失败时文档与条目都保持不变；假设待用户决定。
- 文档：[refresh state.json](refresh-state-json.zh.md)。

### something bite me 反馈插件

- 状态：设计已决定，待实现；未实施｜2026-12-31｜尚无插件、工具、存储、配置或安装构建；本次只改设计文档，实现另行派发。
- 方向：用户要求给 agent 一个专门的记录工具，记录执行中的冲突、模糊点、过度思考、意外发现与阻塞，写明当时在做什么、问题是什么与当前决定，让问题与假设暴露出来，不被当成确定结论。
- 范围：`bite_report` 输入为结构化 `kind`、trim 后非空的 `detail` 与可选纯文本 `evidence`；五类机器枚举（`conflict`、`unknown`、`overthinking`、`accident_finding`、`block`）；记录只追加写入唯一权威 SQLite 数据库，路径由 `dshPath('data', 'tool-bite-report', 'bite-reports.sqlite')` 解析，使用 Node `node:sqlite`，带 `SCHEMA_VERSION` 1、`PRAGMA user_version`、WAL、忙等超时、默认全部保留、可选且默认保留的卸载清理，以及会话与工作区（取不到写 `no_workspace`）字段。模型自愿记录、不做强制；两个工具都声明 `lease: 'exempt'`；不提供查询或导出界面。新增 AI 可调用的只读导出工具 `bite_export`，与 `bite_report` 同属同一功能包与 bundle，只读打开同一 SQLite 数据库，不写文件、不改库，按 `kind`、`session`、`since`、`until` 筛选并按 `after_id`、`limit` 分页，返回含 `id`、`created_at`、`session`、`workspace`、`kind`、`detail`、`evidence`、`schema_version` 的规范 JSON 与模型可见文本；空库或没有记录返回成功空结果，读取失败使用稳定错误码。Web/Desktop 客户端在 `turn/end` 用 toast 提醒本轮有成功记录，文案由 locale 提供，引导用户直接让 AI 导出查看，不再引导使用 SQLite 查看器。bundle `@deepseek-ai/dsh-uitstalie-bite-report` 依赖 FWK core，加入预置 tarball 集合与 `bundled-plugins.json`，在 Web/Desktop 默认安装；无设置页。
- 文档：[something bite me 插件设计](something-bite-me-design.zh.md)。文档记录目的、插件形态与命名、工具 schema 与失败码、导出工具、五类记录、存储、数据库结构、工作区与会话归属、并发迁移与保留、提醒、预置安装、落地文件范围、未定项与当前决定。

## 审查项

用户给 v4.5 新增的审查事项。审查报告记录结论与证据；登记审查事项与结论本身不改变代码、配置或冻结的外置决策。后续 P1 修复或撤回记录在审计报告中；保留的 P2/P3 是待用户审阅与选择的改进方向，尚未批准、尚未实施。

### 新插件包的原子动作审查

- 状态：已完成｜2026-12-24｜来源：用户给 v4.5 新增的事项。
- 报告：[插件原子动作审查报告](plugin-atomic-action-audit.zh.md)；登记记录见[插件原子动作审查](plugin-atomic-action-review.zh.md)。报告覆盖八个自研 bundle 的动作清单、逐项判定、证据、缺口、改进方向与优先级。P1 已全部修复或撤回；保留的 P2/P3 是待用户审阅与选择的改进方向，尚未批准、尚未实施。

## 调研与诊断记录

v4.5 期间完成的调研与诊断记录。登记记录本身不改代码、超时阈值、断言、交付产物或既有条目的状态；记录中的发现、候选方向与待决定事项不因登记而获批或实施。

### 打包 smoke `/desktop-smoke-install` 120 秒超时插桩调研

- 状态：调研/诊断已完成，仅取证；无代码、超时阈值或交付产物改动；待决定事项未批准，附带缺陷待用户决定｜2026-12-26｜同环境有效整链 6 次到达安装，其中 2 次被 120 秒客户端超时截断，4 次返回 HTTP 200 但安装结果为 failed/enable。调查完成不表示产品修复或验收通过。
- 文档：[打包 smoke `/desktop-smoke-install` 120 秒超时插桩调研](packaged-smoke-install-timeout-investigation.zh.md)。记录失败背景与交付产物、6 次有效样本与超时调用链边界、通过样本耗时拆解与重复整树校验/重物化发现、smoke 假阳与 rename EPERM 等附带发现，以及结论边界与待决定事项。

> 2026-12-27：架构收敛波次。feature 服务迁至原生包 `@deepseek-ai/dsh-feature`（`packages/core/feature`）；四个零读取空壳开关（`writableRoots`、`sandboxSoftPolicy`、`bashGuards`、`workspaceSlots`）已删除；`FEATURE_NAMES`（权威定义在 `packages/core/feature/src/feature.ts`）共 15 项：`softToolPolicy`、`agentInstructions`、`toolPairRepair`、`compactionUnload`、`compactionWholeTurnUnload`、`signalDiscipline`、`workspaceRole`、`subagentPresetDefault`、`headlessPolicy`、`alwaysVisibleTools`、`workspaceDecisionSeam`、`workspaceDispatchRelations`、`workspaceStorageMirror`、`providerDeveloperInstructions`、`systemReminderFence`，每项均有真实消费方；`sessionIndexStatus` 与 `sessionSearchDefaultBundle` 已删除，对应决定由 profile 模板与 SQLite 引擎行拥有。原生包不再依赖 `packages/uitstalie/*`：快照归属检查迁入 `@deepseek-ai/dsh-bundled-plugins`，DeepSeek V4 分词器迁入 `@deepseek-ai/dsh-deepseek-tokenizer`，工作区存储迁入 `packages/workspace/workspace-storage`，SDK preset bundle 从共享原生默认值自行注册 `name` 变量，plugin-manager、tool-fs、client-runtime 与 verify-preset-faces 不再导入自研包。base 组合不再硬编码 `superagent.sqlite` 或 `superagent_dispatch`。删除 `SessionStore.listSessions`、`ToolsService.resolve`、`TurnStoppingDecision`、孤立的 pi-ai 1.5.0 补丁与根目录 `pids` 文件；compaction unload 不再声明 `wholeTurns` 选项；整轮卸载改为显式的 `compactionWholeTurnUnload` 开关，并要求同时启用 `compactionUnload` 与 `workspaceDecisionSeam`，`FeatureDefinition.requires` 在加载期拒绝非法组合。波次 2 删除了 home-write/non-critical-write 死实现与跨包残留，只保留最小拒绝归一化；同时解耦了剩余的原生→uitstalie 引用（web-app preset 测试、workspace-storage 移除保护、plugin-manager 目录、brand-export 测试与生成物目录），并新增 `toolPairRepair` 与 `compactionUnload` 两个 feature 开关。波次 3 把 harness 提示词守卫、持久 Workspace 角色及其客户端投影、子 agent 预设默认与 headless `--policy` 表面接入其余四个开关；排序常量、可选客户端/slot 扩展点、通用 Agent 角色词表、tool-face 基线名称以及强绑 CLI/构建面归为通用能力或记录的差异，不设开关。实现位于源码和 `origin/cli-desktop`。
