# v4.5 设计（占位）

[English](README.md) | 中文

> 状态：优化项待评估/待设计，自研插件外置已实施｜2026-12-23｜渐进披露（progressive disclosure）、保留到 v4.5 的旧会话首开卸载策略、意图检查工具的必要性，以及写作规范与检索的独立 lint 插件，由 v4 卸载实测（原文随 01 于 2026-12-20 删除，保留在 git 历史）与 v4 差距决定引出；具体设计未定，均不在 v4 本轮实现。2026-12-20 用户指示：v4.5 作为下一个大迭代目标。2026-12-21：自研插件外置设计已在设计评估中定稿。2026-12-22：最终 5 项确认与最后 2 项归属决策已记录，外置方案冻结，没有开放的设计问题。2026-12-23 分组合并增补：原 `uitstalie-fwk-core` 与原 `uitstalie-dsh` 合并为一个 FWK bundle（工作名沿用 `uitstalie-fwk-core`），只在 bundle 与插件页层合并，内部包仍各自保留，不再有独立的 `uitstalie-dsh` bundle、插件页或依赖边。2026-12-23：用户给 v4.5 新增待审查事项「新插件包的原子动作审查」。2026-12-23：自研插件外置实施完成：八个自研 bundle 已实现，工作区存储路由与镜像已拆为内置组件，common-view 已移除；三项优化项保持待评估或待设计；原子动作审查已于 2026-12-24 完成，报告见 [插件原子动作审查报告](plugin-atomic-action-audit.zh.md)。

> 2026-12-24：用户决定并已实施通用贡献组织者与只读 doctor 诊断：删除能力列表与通用能力门，`dafeiyu` 只提供通用贡献接口，各功能主开关走所属插件自己的逻辑或设置，doctor 提供 `doctor` 工具与 `/doctor` 命令两个同源只读入口；审计报告 P1 第一条随之撤回，涉及能力门或开关的后续改进方向不再适用。设计见 [通用贡献组织者与只读 doctor 诊断](contribution-organizer-and-doctor.zh.md)。

> 2026-12-24：用户决定为 V4.5 FWK 新增知识 refresh 与全局记忆 refresh：`refresh` 只让调用者所在工作区的过期知识退场，`refresh_global` 只处理全局记忆，两者都先只读 scan、提出待审候选，再显式 apply。本文只是设计，不授权实现。设计草案见 [知识 refresh 与全局记忆 refresh_global](knowledge-refresh-and-refresh-global.zh.md)。

> 2026-12-25：用户方向是 dev 需要改进调度能力与大局观。设计已按用户 2026-12-25 回复更新：开放点 a–f 按推荐确认；g 按用户「现状就挺好」保留 2026-12-24 审计现状。本次只做设计，不授权实现，待实现授权。设计草案见[派发控制与全局总览](dispatch-control-and-overview.zh.md)。

## 优化项

暂缓到 v4.5 评估的事项。在此登记既不改 v4 结论，也不改当前工具面。

### 旧会话首开的卸载策略

- 状态：待评估｜2026-12-19｜当前默认值、卸载代码与安装版不变。
- 待评估：是否给首批加 turn-age / tail 上限，以及是否调整首批策略或默认开启范围。
- 实测依据（2026-12-19，`session-ecc925ac` 隔离重放）：1 个 superAgent/`cordis` 极长会话，1,027 个已闭合旧回合；待卸 74 项 / 219,278 token；首批选中 5 个整轮 + 3 条 probe 结果 = 8 项 / 19,998 token，剩余 66 项 / 199,280 token；占用 41%→39%（projected 425,972→406,498），最早改写 surface pos 1，即最后一次手动压缩留下的 `compact-checkpoint` 摘要。未发真实模型请求，未改原会话。
- 推算（未在真实请求上实测）：可缓存前缀约 197,039 token，卸载后立即发下一个请求的整步全价重发尾长约 209,459 token（占 406,498 的 51.5%，约为上次真实 `inputTokens=701` 的 300 倍）；727,040 自动压缩阈值到达推迟约 3.6–6.2 轮。样本仅此 1 个会话、probe 候选仅 5 条，真实重发 usage 未测。
- 决定：2026-12-19 用户决定「先这样吧。保留到 v4.5 去。」；把「旧会话首开的卸载策略」登记为 v4.5 优化项待评估，v4 本轮不再继续处理。
- 与 v4 的关系：v4 差距复查的高优先第 1 项不再计为 v4 开放高优先缺口；v4 后续关闭 M2、M3，把 M4 转到本处，M5 drop、M6 取消，现为高 0 / 中 0 / 低 2 共 2 项开放（低 12 未核实项按 2026-12-19 用户决定延后到最终阶段再跑）。当前默认值、卸载代码与安装版不变。

### 意图检查工具的必要性

- 状态：待评估｜2026-12-19｜两工具保持原样挂载，本轮不移除。
- 待评估：`intent_check` 与 `intent_heuristic` 是否有必要保留，依据其声明成本与实际使用判断。
- 实测依据（2026-12-19）：super 会话 77 轮次、404 次工具调用中，`intent_check` 调用 1 次、`intent_heuristic` 调用 0 次；写本项时复读会话日志为 79 轮次、416 次工具调用，两项计数不变。`$DSH_HOME/data/agent-loop/intent-heuristics.json` 不存在，没有已学习条目。两个工具声明约 672 token（`intent_heuristic` 486、`intent_check` 186），约占 commander ~9,040 token 工具面的 7%（2026-12-20 bcc 后计数；此前 ~9,596 为 bcc 前旧值）。
- 耦合关系：除 `intent_heuristic` 自身的管理动作外，其条目只被 `intent_check` 读取。将来移除宜成对移除两个工具，并保留静态的提问纪律提示段。
- 决定：2026-12-19 用户决定，意图工具先保留，本轮不移除；把「意图检查工具的必要性」登记为 v4.5 优化项待评估。
- 与 v4 的关系：v4 当前差距计数为高 0 / 中 0 / 低 2 共 2 项开放（低 12 延后到最终阶段再跑）；本项不改变该计数。登记本项时的高 1 / 中 6 / 低 5 共 12 项是历史记录（此后中优先第 1 项关闭、高优先 01 转 v4.5、M2/M3 关闭、M4 转 v4.5、M5 drop、M6 取消）。

### 写作规范与检索（独立 lint 插件）

- 状态：待设计｜2026-12-19｜v4 写作规范与检索剩余项转到这里；本轮不改 `writing_lint` 代码。
- 决定：2026-12-19 用户决定，把写作规范与检索剩余项转到 v4.5，做成独立插件，提供整个 lint 工具与方法，不依赖其他插件或组件。
- 一并转来的范围：`prompt_only` 两条（先写英文成稿再翻译、代号首现解释）、确认记录一行账本、面向读者固定引导段、规则以中文为主、`.doc`/`.pdf` 转换、无运行时硬阻断。
- 与 v4 的关系：本项不再计为 v4 开放中优缺口；v4 现为高 0 / 中 0 / 低 2 共 2 项开放（低 12 延后到最终阶段再跑）。

## 设计评估

### 自研插件外置为可安装 bundle

- 状态：方案冻结｜2026-12-23｜实施完成：models、合并后的 FWK core、token-calculator、home-backup、memory、personality、writing-lint 与 workspace 八个自研 bundle 已实现，工作区存储路由与镜像已拆为内置组件，common-view 已移除；设计记录不改动已安装 profile。原子动作审查已于 2026-12-24 完成，报告见 [插件原子动作审查报告](plugin-atomic-action-audit.zh.md)；三项优化项保持待评估/待设计。2026-12-23 增补：原 `uitstalie-fwk-core` 与原 `uitstalie-dsh` 合并为一个 FWK bundle（工作名沿用 `uitstalie-fwk-core`），只在 bundle/插件页层合并，内部包仍各自保留；最后决策仍移除 `common-view`，并把 `persona-card` 先并入 personality 插件。
- 方向：2026-12-21 用户决定，自研 uitstalie 插件（personality、memory、dafeiyu、workspace-tools 等）从内置 bundle 拆出，成为普通可安装、可卸载插件，设置随插件页；官方内置插件保持不变。
- 决策：2026-12-21 用户决定包括连接器式目录安装；默认开启并允许插件依赖；拆成 FWK 与大肥鱼两部分；保留内置的功能开关与需修改源码的部分；所有设置放到插件页面；卸载时显示清理方案；workspace-tools 移除保护看情况；版本跟随 DSH 源码、不单独发布；`tool-writing-lint` 独立插件。2026-12-22 最终确认：按主题重组插件（models 合并 `llm-plus` 与 `models-dev`；`.dsh`、memory、personality、workspace 与 super agent 相关分别放一起；审查 common-view 与可删除项），跟 DSH 源码一起打包，清理默认保留并提供可见的可选删除，接受 `dsh.bundle.requires` 与依赖感知的安装、启用、停用、移除，默认启用仅限 Web 与 Desktop profile。2026-12-22 的最后 2 项决策移除 `common-view`，并把 `persona-card` 先并入 personality 插件。2026-12-23 增补：原 `uitstalie-fwk-core`（dafeiyu、ui-dafeiyu、system-environment）与原 `uitstalie-dsh`（store-atom、tool-dsh-store、ui-tool-dsh-store、agent-instructions-plus）合并为一个 FWK bundle，工作名沿用 `uitstalie-fwk-core`；合并只在 bundle 与插件页层，内部包仍各自保留，不再有独立的 `uitstalie-dsh` bundle、插件页或依赖边。
- 文档：[自研插件外置为可安装 bundle](uitstalie-plugin-externalization.zh.md)。文档记录最终分组、common-view 与删除证据、DSH 源码打包及安装/卸载解析、依赖约定、清理、风险与阶段计划。

### 通用贡献组织者与只读 doctor 诊断

- 状态：已实施｜2026-12-24｜用户决定删除能力列表与通用能力门，改由各插件自管开关，并新增同源只读 doctor 双入口。
- 决定：`fwk/dafeiyu` 只接收与装配通用贡献（提示词段、工具、agent/turn 钩子、释放、作用域），不持有功能门、功能配置、显示元数据或具体功能规则；Plugins 页插件行是唯一主启用入口，persona 默认关闭语义由 `persona-card` 行自己的 `enabled` 配置与设置页控制，director 保持默认行为；FWK core 页只保留 `.dsh` 设置与规则浏览；doctor 核心由 FWK core 装配，`doctor` 工具与 `/doctor` 命令共用同一份只读结构化报告；旧 `dafeiyu.capabilities` 配置不阻断启动、不再生效，并由启动日志与 doctor 报告陈旧键名。
- 文档：[通用贡献组织者与只读 doctor 诊断](contribution-organizer-and-doctor.zh.md)。审计报告 P1 第一条已标注撤回，其他审计发现保持待处理。

### 知识 refresh 与全局记忆 refresh_global

- 状态：设计草案，待用户审阅｜2026-12-24｜只做设计，不授权实现。
- 决定：V4.5 FWK 在只读 doctor 之外为调用者所在工作区新增 `refresh`，并为 `$DSH_HOME/memory` 新增单独的 `refresh_global`；清理先只读列出候选与证据，只有显式 apply 选中的候选才写入；不新增自动清理或确认卡片系统。规则、技能、术语与活动全局记忆条目的来源校验和条件领域写入已设计；先归档后退场保留人工恢复能力。
- 文档：[知识 refresh 与全局记忆 refresh_global](knowledge-refresh-and-refresh-global.zh.md)。草案记录拟议范围、证据强度、工具协议、待用户确认的开放点与未来实施的验证计划。

### 隐藏 Goal 命令与模型工具

- 状态：已实施｜2026-12-25｜已在本地 `cli-desktop` 分支实施；未 push，未安装 RPM。
- 决定：在每个随附组合挂载点禁用 `command-goal` 与 `tool-goal` 两行，隐藏内置 `/goal` 命令及 `get_goal`、`create_goal`、`update_goal` 模型工具；保留 Goal 服务、`goal-round-driver`、GoalBar/UI、上游代码、包与已有 Goal 数据不变。无需修改 profile；这种隐藏是组合选择，不是对 Goal 服务或自定义插件的权限规则。
- 文档：[隐藏 Goal 命令与模型工具](hide-goal-command-and-tools.zh.md)。文档列出所有命令与工具暴露点、受影响的 profile 与 preset、行禁用机制、保留的 Goal 行为、风险与验证计划。

### 派发控制与全局总览

- 状态：已按用户 2026-12-25 回复更新设计｜2026-12-25｜开放点 a–f 按推荐确认；g 保留 2026-12-24 审计现状；只做设计，待实现授权。
- 方向：2026-12-25 用户指示，调度能力与大局观已经变差，dev 需要改进。
- 范围：每个工作区根一个派发级写预留、跨注册工作区的只读总览，以及监督纪律。草案记录与逐调用写租约、完成通知、记忆范围、2026-12-24 审计现状以及与 `.dsh` 工作区索引和工作区记录边界的关系；开放点 a–f 已由用户确认，g 保留审计现状。
- 文档：[派发控制与全局总览](dispatch-control-and-overview.zh.md)。草案记录问题与证据、写预留、全局总览、监督纪律、开放点与未来验证计划。

## 审查项

用户给 v4.5 新增的审查事项。审查报告记录结论与证据；登记与审查结论不改变当前代码、配置或冻结的外置决策。

### 新插件包的原子动作审查

- 状态：已完成｜2026-12-24｜来源：用户给 v4.5 新增的事项。
- 报告：[插件原子动作审查报告](plugin-atomic-action-audit.zh.md)；登记记录见[插件原子动作审查](plugin-atomic-action-review.zh.md)。报告覆盖八个自研 bundle 的动作清单、逐项判定、证据、缺口、改进方向与优先级；发现不视为已批准或已修复。
