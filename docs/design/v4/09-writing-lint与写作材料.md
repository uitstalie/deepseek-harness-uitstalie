# 09 · `writing_lint` 与写作材料

> 状态：现行｜2026-12-10｜2026-12-10 增 opaque_shorthand 分组与先英文后译

一句话结论：`writing_lint` 是把 2026-11-26→28 那批"给领导写汇报页"的习作材料（规则 6、记录 5、样板 121、工具 7）收敛成可执行机检的模型面工具；规则、阈值、校准都来自那批材料，材料本体仍在 superAgent 工作区、未随仓库分发。现状：所有档位默认可见（`tool-face` 的 `ALWAYS_VISIBLE` 豁免 allow 过滤，2026-12-01 起；该常量现同时含 `writing_lint` 与 `workspace_message`），租约分类已按只读处理。

## 1. 工具现状

### 1.1 来源与位置

| 项 | 值 |
|---|---|
| 包 | `@deepseek-ai/dsh-tool-writing-lint`（plugin name `tool-writing-lint`，`inject: ['tools']`） |
| 代码 | `packages/uitstalie/tool-writing-lint/src/{index,tool,lint}.ts` |
| 资产 | `assets/lint-text.mjs`（429 行，零依赖检查器）、`assets/rules.yaml`（213 行，唯一事实源） |
| 来源 | 远端提交加入工具、收录目录、修目录采集（见 git 历史） |
| 目录条目 | `docs/tool-catalog.md` 第 5673 行，写 `tool/call`、`tool/result` |

### 1.2 接口

| 参数 | 必填 | 说明 |
|---|---|---|
| `files` | 是 | 非空路径数组，逐个 `existsSync` 校验，不存在即 `ToolArgsError` |
| `rules` | 否 | 自定义 `rules.yaml`；缺省用随包规则。检查器把 `--rules <path>` 的值当输入文件，故自定义规则时把脚本与该文件复制进临时目录再跑 |
| `noInfo` | 否 | 丢掉 info 级命中，默认 false |

输出是 `totalErrors` 加每文件的 `counts{error,warn,info}` 与 `hits[]`；模型面渲染只给前 20 条非 info 命中。报告带 error 仍正常 resolve，只有参数非法、规则不可读、检查器崩溃（非退出码 1）、JSON 非法或字段缺失才 reject。检查器用当前 Node 子进程执行，`maxBuffer` 64 MB；退出码 1 时仍解析 stdout（有 error 属正常退出）。

### 1.3 规则构成

| 段 | 内容 |
|---|---|
| `spec` | 字号阶梯 h1 30 / h2 26 / h3 24 / body 20 / caption 16 / rule 10；5 阶色板 `#04212E #0A4A63 #38BDF8 #A6E3FA #EAF8FE`；文字纯黑白 |
| `thresholds` | 表格列 ≤5、硬句长 100 字、提示句长 40 字、单句冒号 ≤1、每段抽象名词 ≤3、摘要上限 10 |
| `scopes` / `scope_groups` | `qwen-reader` 按 `id` 切片（`sheet-qwen` → `sheet-hmm`）；`global` 查 cliche/machine/framework/transition_ban，页签内再查 jargon/spoken；md 不分作用域、全文查 |
| `groups` | jargon 12、cliche 17（2026-11-30 补回 `我们`、`建议`）、framework 3、machine 4、spoken 16、transition_ban 4、transition_ok 5（白名单只记录不查） |
| `patterns` | 对举 4 条正则、破折号、元叙述 7 条、自我辩护尾巴 |
| `headings` | 问句 9、口语连接词 7 |
| `prompt_only` | 15 条脚本不查、只给写 skill 照抄的判断型规则（越界推断四条、判定与方案分离、计数单位、来源唯一等） |
| `alignment` / `calibration` | 与旧 `static-check.js` 的对账、四条"为什么不进机检"的证据 |

检查面按 assets README 共 19 项（表格 18 行，`heading.*` 一行拆成问句与口语连接词两项）：`word.jargon` / `word.cliche` / `word.machine` / `word.spoken` / `word.framework` / `pattern.parallel` / `pattern.dash` / `pattern.meta` / `pattern.self_defense` / `pattern.local_path` / `spec.*` / `refs.*` / `tags.balance` / `fig.caption` / `heading.question` / `heading.colloquial` / `sentence.colon` / `table.cols` / `sentence.length`。级别约定：内部工序词、八股词、机器信息、对举、破折号、元叙述、本地路径、规格与引用 → error；口活动补、自造框架词、自我辩护 → warn；句长 → info。

2026-12-10 增补 `opaque_shorthand` 分组（面向用户的文字不许出现读者解不开的记号）：

| 检查项 | 判据 | 级别 |
|---|---|---|
| `shorthand.abbrev` | 正文里未解释的全大写缩写（≥8 字符，如跨下划线常量名） | warn |
| `shorthand.stage` | 阶段代号（`Phase 2`、`阶段3`、`[PS]\d` 形态） | warn |
| `shorthand.symbol` | 正文中的箭头与数学符号（`→ ← ≈ Δ ⇒ ≥ ≤`），图表与公式块豁免 | info |
| `shorthand.code_line` | 行首方案编号（`[I-Z]\d+[.、]` 之类）与连续两个缩写 | warn |
| `shorthand.path_flood` | 单句出现三段以上路径，建议移到括号或附录 | info |

同批加入 `prompt_only` 两条（脚本不查、靠写）：先写英文成稿再翻译，只交译文；代号第一次出现必须用一句普通话解释。写作规范正文见 [2026-12-10-意图确认与快速检索](2026-12-10-意图确认与快速检索.md) 第六节。

### 1.4 已知限制

1. 只量文本层：越界、对比度、SVG 边距要渲染，数字回算要 `numbers.json`，都未并入。
2. 分词是字面匹配，不识别近义改写。
3. 标签会把词拆开：`<b>口</b>径` 不命中"口径"。
4. md 无页签概念，全部按 global 查。
5. 规则文档自身引用禁词，拿它当产物量 error 高是正常的。
6. 内置词表是中文写作规则，英文正文只命中与其文本模式相符的项。

### 1.5 档位与目录位置

| 面 | 现状 |
|---|---|
| `cordis`（全量） | 源码可见；当前安装版 v4alpha3（2026-11-30 构建）尚未含该工具，等下次打包 |
| reviewer / commander / actor / subagent-slim | **默认可见**：由 `tool-face` 的 `ALWAYS_VISIBLE` 常量豁免（2026-12-01）。该常量现两项——`writing_lint` 与 `workspace_message`（回信通道）；`reviewer` / `actor` / `subagent-slim` 的 allow 名单里都没有 `workspace_message`，各多一项，`commander` 的 allow 里本就有，只多 `writing_lint`。新增档位自动继承 |
| 租约分类 | `READ_TOOLS` 已收（见 git 历史），只读会话可调 |
| 工具目录 | 已收录，`ctx.tools` 来源、无第三方依赖 |

默认可见的理由：`writing_lint` 是通用只读检查，与角色无关，reviewer 与 subagent 同样需要它；`workspace_message` 是派发出去后的回信通道，属 harness 通信能力而不是文件权限，缺它时子档位跑完无法把回执发回派发方。写进每档 allow 会让新档漏配，所以收成一处常量。`verify-preset-faces` 按该常量计可见集：四档 token 估算 reviewer 1,910 / commander 7,112 / actor 3,647 / subagent-slim 3,011。`ALWAYS_VISIBLE` 两项分开记账：`writing_lint` 按 catalog 计 157 token（通用只读检查，体量很小），`workspace_message` 计 1,101 token（回信通道，四档固定成本）；所以 reviewer / actor / subagent-slim 各 +2 工具，`commander` 只 +1。只读档按两段记账：工具面 809（4 个 allow 文件工具 528 + `writing_lint` 157 + 冷层读取 `session_event_read` 124）+ 回信通道 1,101 = 1,910，落在 2,000 预算内；subagent-slim 3,011 落在 3,100 预算内。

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
| 材料未随仓库分发 | `rules.yaml` 是快照，规则原文与校准证据在外部目录 | 若要长期维护，把 `规则\` 与 `MANIFEST.csv` 的摘要移进仓库 docs |
| `factcheck.js`、布局审计未并入 | 数字回算与越界/对比度仍是人工脚本 | 明确留在工具侧，不进 `writing_lint` |
| 规则只覆盖中文 | 英文正文只命中文本模式 | 与 `output styles` 一起定英文规则，不硬翻译词表 |
| 周报模板未进规则 | 2026-11-28 那组只有模板与迭代记录，没有可机检条目 | 先作为写 skill 的样板引用，暂不进 `rules.yaml` |

维护入口不变：只改 `rules.yaml`，`node lint-text.mjs --check-rules` 确认解析，`bash test.sh` 确认金标准 0 error、反例仍报错；词表分组定级别，作用域在 `scopes` / `scope_groups` 配。
