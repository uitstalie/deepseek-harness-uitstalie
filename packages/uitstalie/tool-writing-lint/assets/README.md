# writing-tools

文字层机检工具。一个脚本 + 一份参数表，零依赖，读 `rules.yaml` 判定，输出可进 CI。

```bash
node lint-text.mjs 页面.html 报告.md            # 人读
node lint-text.mjs 说明.txt                     # 纯文本同样可查
node lint-text.mjs 页面.html --json             # CI 用
node lint-text.mjs --check-rules                # 只验参数表
bash test.sh                                    # 回归测试（金标准 + 反例 + 作用域）
```

`--json` 输出同时带上当前 `--rules` 文件里的 `promptOnly` 全文数组（没写 `prompt_only` 段就是空数组），由 `writing_lint` 工具每次调用原样交给模型。`prompt_only` 字段必须是字符串列表，写成标量或混入非字符串 / 空项会让检查器以退出码 2 显式报错。

退出码：`0` 无 error｜`1` 有 error｜`2` 用法或参数表解析失败。

`writing_lint` 工具在调用本脚本前，会用 `src/extract.ts` 把 `.docx`、`.pptx`、`.xlsx` 的可见文字抽成临时 `.txt`；`.doc`、PDF 及其他未支持的扩展名在工具层显式拒绝，不会按文本读取。脚本本身仍保持零依赖。

## 它替掉哪一个

| 现有脚本 | 处理 |
|---|---|
| `static-check.js` | **被本工具取代**：词表从代码里挪到 `rules.yaml`，路径不再写死，加 JSON 输出，加标题/双冒号检查 |
| `deck-audit.js`、`contrast.js`、`svg-audit.js` | 不动。它们要渲染，属布局层，本工具不碰 |
| `shots-qwen.js`、`shots-hmm.js` | 不动。节 id 仍写死，接入时改成自动发现 |
| `factcheck.js` | 不动。数字回算需要 `numbers.json` 契约，见 `INTEGRATION.md` 第 5 条 |

## 检查项

| check | 管什么 | 级别 | 出处 |
|---|---|---|---|
| `word.jargon` | 内部工序词（降档码、判据、落点…12 个），**只在 reader 作用域** | error | H-24 |
| `word.cliche` | 口头禅与八股词（口径、一句话、真正、值得、综上所述…17 个，含 2026-11-30 补回的 我们、建议） | error | L-16、L-11、Q-13、S 2.1 |
| `word.machine` | 机器信息（本机、相对路径、sha256） | error | H-5 |
| `word.spoken` | 口活动补（跑通、搞定、差很多、咋…16 个），**只在 reader 作用域** | warn | L-15 |
| `word.framework` | 自造框架词（瓶颈、触顶、资源上限） | warn | Q-15 |
| `pattern.parallel` | 对举：不是…而是／而非／与其…不如／成因在 X，不在 Y | error | H-10 |
| `pattern.dash` | 破折号 `——` | error | L-14 |
| `pattern.meta` | 元叙述（本节想讲、接下来我们看、请记住…） | error | L-10 |
| `pattern.self_defense` | 自我辩护尾巴（虽然…但是…） | warn | Q-11 |
| `pattern.local_path` | 本地绝对路径 `D:\`、`/home/` | error | H-5 |
| `shorthand.abbrev` | 正文里未解释的全大写缩写（2–6 字符）与长常量名（≥8 字符，含下划线）；括号/“即/指”解释与常见技术缩写豁免 | warn | 12-10 §六 |
| `shorthand.stage` | 阶段代号（`Phase 2`、`阶段3`、`P1`/`S3`） | warn | 12-10 §六 |
| `shorthand.symbol` | 箭头与数学符号（`→ ← ≈ Δ ⇒ ≥ ≤ -> <-`） | info | 12-10 §六 |
| `shorthand.code_line` | 行首方案编号（`I1.` 之类）与连续两个缩写 | warn | 12-10 §六 |
| `shorthand.path_flood` | 单句出现三段以上路径 | info | 12-10 §六 |
| `spec.font` / `spec.palette` / `spec.ink` | 字号阶梯、5 阶色板、文字纯黑白 | error | H-1 |
| `refs.*` | 引用命中、外链 0、base64 0 | error | H-3 |
| `tags.balance` | 标签开闭相等 | error | H-3 |
| `fig.caption` | 图注 `图 N` 连续、末尾无句号、与 img 数一致 | error/warn | H-7 |
| `heading.question` / `heading.colloquial` | 标题问句、口语连接词（就是、才叫、到底…） | warn | Q-4、H-23 |
| `sentence.colon` | 一句两个以上冒号（只量 `<p>` 散文，不量表格） | warn | H-12 |
| `table.cols` | md 表格列数 >5 | warn | L-7 |
| `sentence.length` | 超 100 字句数，只报计数 | info | L-1 兜底 |

**不查的 17 条**在 `rules.yaml` 的 `prompt_only` 里：先定问题再定框架、减法归因、判定与方案分离、越界推断四条、计数单位、来源唯一、统计量不搭…这些要判断，脚本查不了；另含先写英文成稿再翻译、代号首现解释两条。它们由 `lint-text.mjs` 从当前生效规则文件原样解析，经 `writing_lint` 工具结果的 `promptOnly` 字段与文本摘要的 `prompt_only` 区块每次交付给模型；只供模型语义自检，不参与 error / warn / info 计数，也不论 `--no-info`、命中多少或用户 `WRITING_RULES.yaml` 是否可用都会完整送达；自定义 `--rules` 文件没有这一段就交付为空，不设交付硬门禁。

## 已验证（2026-11-30 复跑，`bash test.sh` 全绿）

| 样本 | 性质 | error | 备注 |
|---|---|---|---|
| `样板/html/v27-20261127/index.html` | 金标准（封板版） | **0** | 1 warn：L195 一句两个冒号，是真实残留，不影响交付 |
| v24–v26（历史封板版） | 回归 | **0** | 与旧 `static-check.js` 的 FORBIDDEN 命中数一致（均为 0） |
| v16（被否的框架） | 反例 | 1 | 对举"成因在流程，不在模型" |
| `证据原件/qwen-eval-20261126.md` | 未洗的评估备忘 | 60 | 禁词与对举密集，符合预期 |
| `通俗版/v001_…初稿.md` | 反例 | 10 | 破折号 4、元叙述 1、对举 3 |
| `合并版/v007_…按四主题重构.md` | 反例 | 21 | 内部工序词 9 |
| `规则/语体规范.md` | 规则文档（非产物） | 17 | 它本身在引用禁词；说明**产物与规范要分开量** |

作用域回归：同一句"降档码"分别注入 Qwen 与 HarnessMM 两个页签，只报 1 处。
对齐回归：在 v27 里注入"我们""建议""D:/dqc/a.js""D:\dqc\a.js"，报出 cliche 2 处、local_path 2 处。

### 两处反向校准（写进 `rules.yaml` 的 `calibration`）

- **L-1「单句 40 字」不进机检**：在 v27 上命中 67/109 句，而其中多数是 W-18 明确允许的"总起 + 列举"式长句。硬卡会把金标准判死，故只作 prompt 规则，脚本以 100 字兜底且只报计数。
- **「机制」「约束」不入词表**：v27 里"机制"出现 13 次且多为必要用法；"约束"在周报里是正当术语。词表只收无解释就不能用的词。

## 改词表 / 改阈值

1. 只改 `rules.yaml`，不动脚本。
2. `node lint-text.mjs --check-rules` 确认解析（脚本会拒绝缺段、色板不是 5 阶、列表写成标量、`prompt_only` 不是非空字符串列表）。
3. `bash test.sh` 确认金标准仍 0 error、反例仍报错。

词表分组决定级别：`jargon`/`cliche`/`machine` → error；`spoken`/`framework` → warn。作用域在 `scope_groups` 配：`global` 全文生效，页签名只在该 `id` 区间生效（`scopes` 里配 `start_id`/`end_id`）。

## 与 static-check.js 的差异（2026-11-30 对齐）

比对方法：用脚本从 `工具/static-check.js` 提取 `forbidden`、`jargon`、`spoken`、标题连接词正则四张表，与 `rules.yaml` 的分组逐项求差，不凭记忆。

**已归零**：旧 `forbidden` 表 12 项，此前已对齐 9 项（本机、相对路径、sha256、口径、一句话、真正、值得、破折号，以及 `D:\` 形式）；本次补入 `我们`、`建议`（进 `cliche`），并把路径正则扩到 `D:/` 形式，至此 12 项全覆盖。两写法等价，`盘符+反斜杠` 与 `盘符+正斜杠` 都命中。

**仍有差异（旧脚本有、本工具未收）**：

| 旧表项 | 旧脚本作用范围 | 未收原因 | 建议 |
|---|---|---|---|
| 复查、互引、路数、机读 | 仅 Qwen 页签切片 | 属该页签的内部工序词，H-24 未列 | 有对应页签时加进 `jargon` 并在 `scopes` 里限定 |
| 别指望、靠什么 | Qwen 页签切片 | 是标题/表头问句，现有 `headings.question` 已覆盖同义判定 | 需要逐字命中再入表 |
| 字段 | Qwen 页签切片 | H-24 明确只在"含义不是表单格子"时禁，字面匹配会误伤 | 不入词表，交人判 |
| 弄、挺、蛮 | Qwen 页签切片 | 单字/高频词，全局匹配误伤大（"弄清楚"已收） | 入 `scopes` 限定的页签词表 |
| 打死 | 标题连接词 | 极端口语，报告标题里罕见 | 可加进 `headings.colloquial` |

结论：默认全局规则已与旧脚本对齐；剩余差异全部是"旧脚本只对某个页签生效"的词，需要作用域配置，不是漏收。

## 已知限制

1. **只量文本层**。越界、对比度、SVG 边距要渲染，仍由 `deck-audit`/`contrast`/`svg-audit` 管；数字回算要 `numbers.json`，尚未并入。
2. **标签会把词拆开**：掩码把标签换成空格，`<b>口</b>径` 不会命中"口径"。这是为避免误伤做的取舍——词被标签拆开时本来就该人工看。
3. **md 不分作用域**：md 没有页签概念，全部按 `global` 查。
4. **分词是字面匹配**：不处理近义改写。"省下一大截"不命中"省一大截"。
5. **规则文档不要当产物量**：`规则/*.md` 自身引用禁词，`error` 高是正常的。
