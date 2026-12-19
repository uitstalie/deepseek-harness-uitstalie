# 09 · `writing_lint` 与写作材料

> 状态：现行｜2026-12-17｜2026-12-16 定位改为持续改进工具，扩展非代码交付文档格式并明确全 agent 交付前清洗要求；2026-12-17 每次调用经 personality 读取器读取当前用户 `WRITING_RULES.yaml`，把常驻核心（前 20 条）之外的启用规则作为独立 `writingRules.onDemand` 区块纳入报告/提示（缺失无额外规则、损坏显式 unavailable、不改 lint 计数与结构）；2026-12-17 复核档位工具面计数与预算（四档均超预算，预算未改）；2026-12-19 按当前 catalog 重估：`writing_lint` ~248、`workspace_message` ~1,316，四档仍 7/~2,216、24/~9,596、20/~4,545、12/~3,317，预算常量未改，超预算现状见 06

一句话结论：`writing_lint` 是持续改进的模型面写作检查工具——规则随模型写作习惯变化在 `assets/rules.yaml` 持续演进，`rules.yaml` 仍是唯一事实源；初始规则、阈值、校准来自 2026-11-26→28 那批"给领导写汇报页"的习作材料（规则 6、记录 5、样板 121、工具 7），材料本体仍在 superAgent 工作区、未随仓库分发。现状（2026-12-16）：所有 agent 在交付非代码文档（Markdown、HTML、纯文本、Word .docx、PowerPoint .pptx、Excel .xlsx）前必须对交付物跑 `writing_lint` 并修完 error，warn 按判断处理；工具说明随每次请求的 schema 下发给全部档位/座位（`tool-face` 的 `ALWAYS_VISIBLE` 豁免 allow 过滤），即时对话回复不 lint。

## 1. 工具现状

### 1.1 来源与位置

| 项 | 值 |
|---|---|
| 包 | `@deepseek-ai/dsh-tool-writing-lint`（plugin name `tool-writing-lint`，`inject: ['tools']`） |
| 代码 | `packages/uitstalie/tool-writing-lint/src/{index,tool,lint,extract}.ts`；`extract.ts` 是单独的 OOXML 文本抽取层 |
| 资产 | `assets/lint-text.mjs`（零依赖检查器）、`assets/rules.yaml`（唯一事实源） |
| 来源 | 远端提交加入工具、收录目录、修目录采集（见 git 历史） |
| 目录条目 | `docs/tool-catalog.md` 的 `@deepseek-ai/dsh-tool-writing-lint` 一节，写 `tool/call`、`tool/result` |
| 依赖 | 检查器本体零依赖；抽取层用工作区已有依赖 `fflate` 解包 OOXML，工作区包 `@deepseek-ai/dsh-error` 提供类型化失败 |

### 1.2 接口

| 参数 | 必填 | 说明 |
|---|---|---|
| `files` | 是 | 非空路径数组，逐个 `existsSync` 校验，不存在即 `ToolArgsError` |
| `rules` | 否 | 自定义 `rules.yaml` 路径；缺省用随包规则。检查器把 `--rules <path>` 当选项值直接读取该文件，不把它当输入文件 |
| `noInfo` | 否 | 丢掉 info 级命中，默认 false |

输出是 `totalErrors` 加每文件的 `counts{error,warn,info}` 与 `hits[]`，再加一个独立的 `writingRules` 区块（`status` 为 `ok` 或 `unavailable`，`residentCount`、`onDemand[]` 含 `id`/`text`，不可用时带 `error`）；`writingRules` 不改原有 lint 计数与逐文件结构。模型面渲染只给前 20 条非 info 命中，并在其后追加按需 `writing_rules` 行（或显式 `writing_rules unavailable` 行）。报告带 error 仍正常 resolve，只有参数非法、格式不支持、文档抽取失败、规则不可读、检查器崩溃（非退出码 1）、JSON 非法或字段缺失才 reject。检查器用当前 Node 子进程执行，`maxBuffer` 64 MB；退出码 1 时仍解析 stdout（有 error 属正常退出）。

#### 1.2.1 支持的交付文档格式

格式按扩展名分类（`src/extract.ts` 的 `documentInput`）；每文件结果的 `type` 表示实际检查模式（`html` / `md` / `text`），`file` 始终回原路径。Markdown、HTML 与纯文本把原文件直接交给检查器；OOXML 先由抽取层转成文字，再写入临时 `.txt` 交给检查器，报告中的行号指抽取后的文字行。

| 格式 | 扩展名 | 抽取与检查方式 | 保留的检查 |
|---|---|---|---|
| Markdown | `.md`、`.markdown` | 原文件直接交检查器（`md` 模式） | 现有词/句/句式项 + md 标题与表格列检查 |
| HTML | `.html`、`.htm` | 原文件直接交检查器；等长掩码去掉注释、`style`、`script` 与标签，只查可见文字；作用域仍按 `id` 锚点切片 | 现有词/句/句式项 + 规格、引用、标签配平、图注、标题检查 |
| 纯文本 | `.txt` | 原文件直接交检查器（`text` 模式，不做 md 结构检查） | 现有词/句/句式与本地路径等文本项 |
| Word | `.docx` | `fflate` 解包，抽取正文、页眉、页脚、脚注、尾注的可见文字（`<w:t>`，不含删除文本与域代码） | 文本项（全局作用域）；不跑 HTML/md 结构项 |
| PowerPoint | `.pptx` | `fflate` 解包，按幻灯片文件序号抽取 `<a:t>` 文字 | 文本项（全局作用域）；不跑 HTML/md 结构项 |
| Excel | `.xlsx` | `fflate` 解包，按工作表文件序号抽取被单元格引用的共享字符串、内联字符串与公式缓存字符串 | 文本项（全局作用域）；不跑 HTML/md 结构项 |

无法抽取时显式失败，不静默按文本读：不支持的文件格式（包括旧版 `.doc`、`.pdf` 和未列扩展名）在参数校验阶段抛 `ToolArgsError`，消息列出支持格式并提示先转换（可用时由 `document_convert` 转成支持格式）；OOXML 归档损坏、缺必需部件（如 `word/document.xml`）、共享字符串索引非法或整篇抽不出文字时抛 `WRITING_LINT_EXTRACTION_FAILED`。旧版 `.doc` 与 `.pdf` 不走仓库里的 LibreOffice 转换（`office-kit` 只挂在 Web/SDK 组合、依赖 agent 与 office 服务），需要调用方先转成 `.docx`、`.md` 或 `.txt`。

规则本身不因格式扩展改变：`rules.yaml` 继续按原流程随模型写作习惯演进；抽取层只负责把交付物带到同一套检查器与规则面前。

#### 1.2.2 用户写作规则（按需区块）

每次 `writing_lint` 检查请求都通过 personality 包的读取器读取当前用户 `DSH_HOME/personality/WRITING_RULES.yaml`（位置、解析、排序与常驻上限由 personality 拥有，`tool-writing-lint` 不重复实现解析逻辑）。已启用规则按现行确定序（`order` 升序、同 `order` 按 `id`）取前 20 条作为常驻核心，已由 `personality:writing-rules`（695）注入系统提示词；其余启用规则作为 `writingRules.onDemand`（id 与文本）进入报告，供模型在修改文档时自检，禁用规则不出现。文件缺失视为无额外规则（`status: "ok"`、空 `onDemand`）；存在但损坏或超限按 personality 既有语义显式返回 `status: "unavailable"` 与可读错误，不静默忽略、不回退默认。`rules.yaml` 的机检规则与该区块相互独立：用户写作规则是自由文本，不臆造到检查项的映射，原有 lint issue 计数与结构契约不变。

### 1.3 规则构成

| 段 | 内容 |
|---|---|
| `spec` | 字号阶梯 h1 30 / h2 26 / h3 24 / body 20 / caption 16 / rule 10；5 阶色板 `#04212E #0A4A63 #38BDF8 #A6E3FA #EAF8FE`；文字纯黑白 |
| `thresholds` | 表格列 ≤5、硬句长 100 字、提示句长 40 字、单句冒号 ≤1、每段抽象名词 ≤3、摘要上限 10 |
| `scopes` / `scope_groups` | `qwen-reader` 按 `id` 切片（`sheet-qwen` → `sheet-hmm`）；`global` 查 cliche/machine/framework/transition_ban，页签内再查 jargon/spoken；md、纯文本与 OOXML 抽取文本不分作用域、全文查 |
| `groups` | jargon 12、cliche 17（2026-11-30 补回 `我们`、`建议`）、framework 3、machine 4、spoken 16、transition_ban 4、transition_ok 5（白名单只记录不查） |
| `patterns` | 对举 4 条正则、破折号、元叙述 7 条、自我辩护尾巴 |
| `headings` | 问句 9、口语连接词 7 |
| `prompt_only` | 17 条脚本不查、只给写 skill 照抄的判断型规则（越界推断四条、判定与方案分离、计数单位、来源唯一、先英文成稿再翻译、代号首现解释等） |
| `alignment` / `calibration` | 与旧 `static-check.js` 的对账、四条"为什么不进机检"的证据 |

检查面共 24 项：原有 19 项（表格 18 行，`heading.*` 一行拆成问句与口语连接词两项）为 `word.jargon` / `word.cliche` / `word.machine` / `word.spoken` / `word.framework` / `pattern.parallel` / `pattern.dash` / `pattern.meta` / `pattern.self_defense` / `pattern.local_path` / `spec.*` / `refs.*` / `tags.balance` / `fig.caption` / `heading.question` / `heading.colloquial` / `sentence.colon` / `table.cols` / `sentence.length`；2026-12-10 增补 5 项 `shorthand.*`（见下表，已落入 `rules.yaml` 与 `lint-text.mjs`）。级别约定：内部工序词、八股词、机器信息、对举、破折号、元叙述、本地路径、规格与引用 → error；口活动补、自造框架词、自我辩护 → warn；句长 → info。

2026-12-10 增补 `opaque_shorthand` 分组（面向用户的文字不许出现读者解不开的记号）：

| 检查项 | 判据 | 级别 |
|---|---|---|
| `shorthand.abbrev` | 正文里未解释的 2–6 字符全大写缩写与 ≥8 字符长常量名（含下划线），括号或“即/指”解释与常见技术缩写豁免 | warn |
| `shorthand.stage` | 阶段代号（`Phase 2`、`阶段3`、`[PS]\d` 形态） | warn |
| `shorthand.symbol` | 正文中的箭头与数学符号（`→ ← ≈ Δ ⇒ ≥ ≤`、`->` `<-`），图表与公式块豁免 | info |
| `shorthand.code_line` | 行首方案编号（`[I-Z]\d+[.、]` 之类）与连续两个缩写 | warn |
| `shorthand.path_flood` | 单句出现三段以上路径，建议移到括号或附录 | info |

同批加入 `prompt_only` 两条（脚本不查、靠写）：先写英文成稿再翻译，只交译文；代号第一次出现必须用一句普通话解释。写作规范正文见 [2026-12-10-意图确认与快速检索](2026-12-10-意图确认与快速检索.md) 第六节。

### 1.4 已知限制

1. 只量文本层：越界、对比度、SVG 边距要渲染，数字回算要 `numbers.json`，都未并入；OOXML 的版式、批注、图片与备注也不查。
2. 分词是字面匹配，不识别近义改写。
3. 标签会把词拆开：`<b>口</b>径` 不命中"口径"。
4. md、纯文本与 OOXML 抽取文本无页签概念，全部按 global 查（无匹配页签窗口时 `jargon` / `spoken` 也全文生效）。
5. 规则文档自身引用禁词，拿它当产物量 error 高是正常的。
6. 内置词表是中文写作规则，英文正文只命中与其文本模式相符的项。
7. OOXML 抽取只覆盖可见文字部件：docx 不含批注、pptx 不含备注、xlsx 不含公式与非文本单元格；报告行号是抽取文字的行号，不是原文档页码。旧版 `.doc`、`.pdf` 与未列扩展名显式不支持，需先转换。

### 1.5 档位与目录位置

| 面 | 现状 |
|---|---|
| `cordis` / `standard` / `ptc`（无 tool-face 行的全量面） | 源码可见；工具由 base 挂载，这些档位看宿主机全量工具面，包含该工具 |
| reviewer / commander / actor / subagent-slim / minimal / chat（带 allow 的档位） | **默认可见**：由 `tool-face` 的 `ALWAYS_VISIBLE` 常量豁免 allow 过滤（2026-12-01）。该常量现两项——`writing_lint` 与 `workspace_message`（回信通道）；`reviewer` / `actor` / `subagent-slim` 的 allow 名单里都没有 `workspace_message`，各多一项，`commander` 的 allow 里本就有，只多 `writing_lint`。新增档位自动继承 |
| 租约分类 | `READ_TOOLS` 已收（见 git 历史），只读会话可调 |
| 工具目录 | 已收录，`ctx.tools` 来源；抽取层使用工作区已有依赖 `fflate` |

默认可见的理由：`writing_lint` 是通用只读检查，与角色无关，reviewer 与 subagent 同样需要它；`workspace_message` 是派发出去后的回信通道，属 harness 通信能力而不是文件权限，缺它时子档位跑完无法把回执发回派发方。写进每档 allow 会让新档漏配，所以收成一处常量。2026-12-01 的 token 估算（按当时 catalog）为 reviewer 1,910 / commander 7,112 / actor 3,647 / subagent-slim 3,011；2026-12-17 按当前 catalog（`verify-preset-faces`）重算为 reviewer 7 工具 ~2,216 / commander 24 工具 ~9,596（补入 `intent_check` / `intent_heuristic` 后 9,787；补入前 22 工具 ~9,115；移除 task 派发预算字段后 9,596）/ actor 20 工具 ~4,545 / subagent-slim 12 工具 ~3,317，四档均超出各自预算（2,000 / 8,000 / 4,000 / 3,100），预算常量未调整；2026-12-17 用户决定 commander 8,000 告警预算常量先保留不动：缓存命中率此前稳定约 99%，现约 95%（原因主要是 compaction/prune 改写历史）；阈值先保留不动，后续大概率调整。`ALWAYS_VISIBLE` 两项分开记账：2026-12-01 旧估算为 `writing_lint` 157 token、`workspace_message` 1,101 token；2026-12-19 按当前 catalog 重测为 `writing_lint` ~248、`workspace_message` ~1,316（+215），常驻合计 1,564（占 reviewer 2,000 预算的 78.2%、占其 2,216 总面的 70.6%），所以 reviewer / actor / subagent-slim 各 +2 工具，`commander` 只 +1。四档仍为 reviewer 7 / ~2,216、commander 24 / ~9,596、actor 20 / ~4,545、subagent-slim 12 / ~3,317，预算 2,000 / 8,000 / 4,000 / 3,100 未改、均为非阻断超预算；原因同 06：常量停在 2026-11-30 / 12-01 的旧工具面。

“所有 agent 交付非代码文档前必须跑 `writing_lint` 并修完 error”由工具说明承载：`writing_lint` 的工具说明随每次请求的 `tools` schema 下发给所有档位/座位（Native 直接面与 PTC 程序的工具说明来自同一 schema），不依赖用户是否配置写作规则，也不新增按座位区分的分支。`personality:writing-rules` 继续只承载用户可扩写的写作口径；即时对话回复由 10 §4.1 的固定段约束，不进入本工具。

## 2. 参考材料

### 2.1 位置与快照

材料在 superAgent 工作区的 `写作材料\`，是 2026-11-27 那轮"给领导写汇报页"的原始快照，2026-11-28 追加周报模板一组。索引见该目录 `README.md`，全量清单是 `MANIFEST.csv`（路径、字节、SHA-256），收集脚本 `collect.ps1`。README 写明材料服务两个当时在成型的东西：`refresh-article-skills`（把报告/页面按规则重写的能力）与 `output styles`（写作产出的风格约束）。

四类材料的用法分工：**规则**是结论，**记录**是过程，**样板**是轨迹，**工具**是验收。`rules.yaml` 的 `meta.source` 记为"写作材料-20261128 快照"。

### 2.2 结构与数量

| 目录 | 数量 | 内容 |
|---|---:|---|
| `规则\` | 6 | 可直接落进 skill 的规范 |
| `记录\` | 5 | 用户原话、逐轮验证、事实核查 |
| `样板\html\` | 27 + 24 | v1–v27 封板 zip；v27 解包目录（`index.html` 44,819 B、5 张 SVG、10 份证据原件、MANIFEST、`static-check.js`） |
| `样板\报告\` | 56 + 14 | 通俗版 v001–v028（md 与 zip）、合并版 v001–v007 |
| `工具\` | 7 | 机检与量测脚本 |
| `周报模板\` | 10 | 2026-11-28 追加：模板 v0–v4、迭代记录、原始需求、飞书导出 |

### 2.3 规则六份与出处标记

| 文件 | 条目 | 管什么 |
|---|---|---|
| `汇报写作经验总结.md` | S | 总纲：文字、语法、语言逻辑、文章组织、HTML 风格、去八股六条线，附十项自检与十处典型修正 |
| `语体规范.md` | Q-1…Q-15 | 评估类报告的说法：能力上限用减法、只给判定、跨批对齐版本 |
| `HTML汇报规范.md` | H-1…H-25 | 页面规格、图注、量测、封板、领导版凝练、词表机检、数字回算 |
| `写作规范.md` | W | Markdown 报告的结构与证据写法 |
| `语言规范.md` | L | 句法与用词 |
| `文风样本.md` | — | 正反例样本，改稿时对照 |

`rules.yaml` 每条的"出处"就是这套标记：`[H]` HTML 汇报规范、`[Q]` 语体规范、`[W]` 写作规范、`[L]` 语言规范、`[S]` 汇报写作经验总结、`[X]` 意见记录。改词表时用它能回溯到规则原文。

### 2.4 记录与样板

| 记录 | 内容 |
|---|---|
| `意见记录.md` | #1–#37：用户原话、解读、落点、动作；规则都从这些否掉的说法里长出来 |
| `验证-事实复核.md` / `验证-事实复核-qwen.md` | 报告数字与证据原件的核对 |
| `验证-DSH会话抽检.md` | 本地会话抽检方法与结果 |
| `事实核查-第二轮-20261127.md` | 汇报页第二轮核查，含两处口径差 |

样板是轨迹而非结论：`v1 → v16` 是被否的框架（含一次整篇方向错误），`v17 → v27` 是领导版成型过程；相邻两版的 diff 就是"用户否了什么、改成了什么"。报告侧同理，通俗版 v001 是初稿，合并版 v007 是按四主题重构。

### 2.5 既有工具（7）

| 脚本 | 用途 |
|---|---|
| `static-check.js` | 引用命中、标签配平、禁词/对举/口语词、字号色板——`lint-text.mjs` 的前身 |
| `factcheck.js` | 按随包数据回算页面数字 |
| `deck-audit.js` | 文本盒与容器边框距离、横向溢出 |
| `contrast.js` | 全页对比度审计 |
| `svg-audit.js` | 图内字形边距 |
| `shots-qwen.js` / `shots-hmm.js` | 按节切片截图，逐节目检 |

验收门槛是这些脚本的实数（禁词 0、越界 <10px 为 0、对比度 0 不达标、SVG 边距 ≥12px），不是"看起来差不多"。

### 2.6 校准样本

assets README 记录 2026-11-30 复跑 `bash test.sh` 全绿：

| 样本 | 性质 | error |
|---|---|---:|
| `样板/html/v27-20261127/index.html` | 金标准（封板版） | **0**（1 warn：L195 双冒号真实残留） |
| v24–v26 封板版 | 回归 | 0（与旧脚本 FORBIDDEN 命中数一致） |
| v16 | 反例（被否框架） | 1（"成因在流程，不在模型"） |
| `证据原件/qwen-eval-20261126.md` | 未洗评估备忘 | 60 |
| `通俗版/v001_…初稿.md` | 反例 | 10（破折号 4、元叙述 1、对举 3） |
| `合并版/v007_…按四主题重构.md` | 反例 | 21（内部工序词 9） |
| `规则/语体规范.md` | 规则文档（非产物） | 17 |

作用域回归：同一句"降档码"分别注入 Qwen 与 HarnessMM 页签，只报 1 处。对齐回归：v27 注入"我们""建议""D:/dqc/a.js""D:\dqc\a.js"，报 cliche 2 处、local_path 2 处。

### 2.7 反向校准与旧脚本对齐

两条反向校准写进 `calibration`：L-1 的"单句 40 字"在 v27 命中 67/109 句（列举式长句是 W-18 允许的写法），故只进 prompt，脚本以 100 字兜底且只报计数；"机制""约束"在产物里可能是正当术语，不入词表，只收无解释就不能用的词。

与 `static-check.js` v1 的对账：旧 `forbidden` 12 项已全部覆盖（补入 `我们`、`建议`，路径正则扩到正斜杠）；仍差 11 项，全部是"旧脚本只对 Qwen 页签生效或需人判"的词（jargon 7：复查、互引、别指望、靠什么、字段、路数、机读；spoken 3：弄、挺、蛮；标题连接词 1：打死），属作用域配置差异而非漏收。

### 2.8 材料边界

- 样板与证据原件含内部单号、生产数据与仓库名，正文脱敏过，原件是生产原文；对外复用前要替换。
- 规则与记录是那一轮的结论、不是定稿；落地时规则冲突以"读者能否据此复核"为准，并写回 `意见记录.md`。
- 目录是 2026-11-27 快照；源仍在 `note\` 与 `调研\html\`，后续迭代先改源再重跑收集。

## 3. 现状缺口与后续

| 缺口 | 影响 | 建议动作 |
|---|---|---|
| ~~四个派生档 allow 未收 `writing_lint`~~ | 已解决（2026-12-01）：`tool-face` 的 `ALWAYS_VISIBLE` 现含 `writing_lint` 与 `workspace_message`（回信通道），四档默认可见 | — |
| ~~G11 旧「仓内 docs 门」~~ | 已关闭/被取代（2026-12-16）：用户把要求改为「所有 agent 写完要交付的非代码文档后必须跑 `writing_lint` 并清洗」，不再要求给 `docs/` 新建 CI 门；`scripts/run-gates.ts` 的文档门保持原样 | — |
| 所有 agent 的交付前清洗要求 | 已落地（2026-12-16）：工具说明覆盖所有非代码文档与 error 修复要求，所有档位默认可见；格式抽取覆盖 md/html/纯文本/docx/pptx/xlsx，不支持格式显式失败。**产品层没有硬阻断**：`writing_lint` 有 error 仍正常返回，`present` / `document_convert` 等未加「有 error 不可交付」的门；阻断发生在模型交付流程（工具说明 + 写作规则），不是运行时强制 | 是否把「error 不可交付」做成 `present` 等交付工具的硬门，另行设计 |
| 旧 `.doc` 与 `.pdf` 不支持 | 显式报错而非乱读；Web/SDK 组合可由模型先用 `document_convert` 转成 `.docx` / `.txt` | 如未来要在基础面支持旧格式，再接转换服务并保持失败可诊断 |
| ~~`writing_lint` 只给 bundler 规则，看不到用户写作规则~~ | 已解决（2026-12-17）：常驻核心 20 条在 695 段，其余启用规则由 `writing_lint` 报告的独立 `writingRules.onDemand` 区块呈现；不新增检索工具 | — |
| 材料未随仓库分发 | `rules.yaml` 是快照，规则原文与校准证据在外部目录 | 若要长期维护，把 `规则\` 与 `MANIFEST.csv` 的摘要移进仓库 docs |
| `factcheck.js`、布局审计未并入 | 数字回算与越界/对比度仍是人工脚本 | 明确留在工具侧，不进 `writing_lint` |
| 规则只覆盖中文 | 英文正文只命中文本模式 | 与 `output styles` 一起定英文规则，不硬翻译词表 |
| 周报模板未进规则 | 2026-11-28 那组只有模板与迭代记录，没有可机检条目 | 先作为写 skill 的样板引用，暂不进 `rules.yaml` |

维护入口不变：只改 `rules.yaml`，`node lint-text.mjs --check-rules` 确认解析，`bash test.sh` 确认金标准 0 error、反例仍报错；词表分组定级别，作用域在 `scopes` / `scope_groups` 配。规则随模型写作习惯变化持续迭代，格式扩展不改规则；`src/extract.ts` 只负责抽取，不复制词表。
