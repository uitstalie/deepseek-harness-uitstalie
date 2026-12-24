---
description: "面向模型的 writing_lint 工具：用包内零依赖检查器扫描指定文件，返回逐文件计数与机器可读命中。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-writing-lint

[English](README.md) | 中文

## 概述

`dsh-tool-writing-lint` 注册 `writing_lint` 工具：用随包零依赖检查器扫描指定的非代码文档，返回逐文件的 error、warning、info 计数与机器可读命中。Markdown、HTML 与纯文本原样检查；Word、PowerPoint 与 Excel 的 OOXML 文件先用 `fflate` 抽取可见文字。每次报告还会带上当前生效规则文件的完整 `prompt_only` 规则，以及 `WRITING_RULES.yaml` 中超出常驻核心的已启用写作规则。有 error 不会让调用失败：带问题的报告照常返回；只有参数非法、格式不支持、文档不可读、规则集不可读或 `prompt_only` 字段非法才拒绝。交付任何非代码文档前运行本工具并修完所有 error。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发者注记](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

把插件挂在工具注册表旁边；它注入 `tools`，为当前作用域注册一个工具。`@deepseek-ai/dsh-uitstalie-writing-lint` bundle 为 Web 与 Desktop profile 插入该行；本包也仍可直接加载到自定义组合中。

```yaml
- name: '@deepseek-ai/dsh-tool-writing-lint'
```

调用 `writing_lint`：`files`（必填的路径数组）、可选 `rules`（`rules.yaml` 路径，缺省用包内规则）、可选 `noInfo`。结果是 `totalErrors`、逐文件的 `counts` 与 `hits`、检查器实际加载的规则文件中全部 `prompt_only` 原文组成的 `promptOnly` 数组，以及独立的 `writingRules` 区块（`status`、`residentCount`、`onDemand`，不可用时带 `error`）；该区块不改变 lint 计数或逐文件结果。模型可见文本会在 lint 摘要与用户写作规则之后，用独立的 `prompt_only` 区块渲染 `promptOnly`；无论有 error、零命中、`noInfo` 还是触发每文件 20 条命中摘要上限，成功调用都会带上同一份规则。自定义 `rules` 原样交付该文件的 `prompt_only` 条目，没有该段则为空列表；`prompt_only` 字段非法会显式拒绝，绝不回退成包内列表。

支持的输入：Markdown（`.md`、`.markdown`）、HTML（`.html`、`.htm`；只检查可见文字，排除 `script`、`style` 与注释，HTML 结构与作用域检查仍然生效）、纯文本（`.txt`）、Word（`.docx`）、PowerPoint（`.pptx`）、Excel（`.xlsx`）。OOXML 文字分别抽取 Word 的主文档、页眉、页脚、脚注与尾注，PowerPoint 的幻灯片，以及 Excel 实际使用的单元格文字，再按纯文本检查（不走 HTML 或 Markdown 结构规则）。OOXML 报告里的行号指抽取后的文字，`type` 表示检查模式（`html`、`md` 或 `text`）。

不支持的扩展名（包括旧版 Word `.doc`、PDF 及其他未列格式）会以 `ToolArgsError` 拒绝，消息里有文件名与支持列表；不会因为扩展名未知就把文件当文本读。损坏、缺必需部件或抽不出文字的 OOXML 文件会以 `WRITING_LINT_EXTRACTION_FAILED` 拒绝。工具说明把交付规则带给所有 agent；`@deepseek-ai/dsh-uitstalie-writing-lint` bundle 挂载该工具，带 allow 的档位由 `ALWAYS_VISIBLE` 档位面保证可见。

每次调用都通过本包自带的规则读取器读取当前用户的 `DSH_HOME/personality/WRITING_RULES.yaml`，因此文件位置、解析、排序与常驻上限不要求 personality 插件或服务。文件缺失视为无额外规则；存在但格式错误或超限时显式报告 `writingRules.status = "unavailable"` 与 `error`，摘要打印 `writing_rules unavailable: ...`。超出常驻核心的已启用规则以 id 与文本列在 `writingRules.onDemand` 中，供模型修改时自检；禁用规则绝不出现。这些规则是自由文本提示，不是检查项：不臆造到检查器规则的映射，原有 lint 命中保持不变。用户写作规则与包内 `prompt_only` 规则是两条独立通道：用户文件缺失或不可用不会让 `promptOnly` 丢失，包内规则不会进入 `onDemand`，包内规则交付失败也不会伪装成 `writingRules.status = "unavailable"`。

内置规则还会检查面向读者文本里的不明记号：未解释的全大写缩写与长常量（`shorthand.abbrev`）、阶段代号（`shorthand.stage`）、箭头与数学符号（`shorthand.symbol`）、行首方案编号与连续两个缩写（`shorthand.code_line`），以及单句出现多段路径（`shorthand.path_flood`）。代码片段与围栏、HTML 注释/style/script、Markdown 表格、以及括号里给出解释的缩写不查；缩写、阶段代号与电报式行是 warning，符号与路径是 info。包内 `assets/rules.yaml` 声明了 17 条 `prompt_only` 规则；`lint-text.mjs` 从它实际检查所用的同一份生效规则文件解析，并在 `--json` 报告中以 `promptOnly` 返回，工具每次调用都完整交付全部条目。它们只是供模型自检的判断性提示：不做机检，不计入 `totalErrors`、逐文件 `counts` 或 `hits`，也不由宿主交付钩子或文件写拦截强制执行。工具描述仍要求所有 agent 交付前运行并修完所有 error，那是给 agent 的纪律，不是代码门禁。

检查器以 `assets/lint-text.mjs` 与 `assets/rules.yaml` 随包发布；`src/extract.ts` 负责 OOXML 文字抽取；工具用当前 Node 二进制执行检查器并解析 `--json` 输出。规则文本只存在于当前生效的 `rules.yaml`；工具及其测试不保存 `prompt_only` 列表的第二份副本。

<a id="model-experience"></a>
## 模型体验

### 检查报告

#### 模型看到什么

工具返回结构化报告与一段紧凑文本摘要：总 error 数、每个文件的计数、最多 20 条非 info 命中，适用时的一行按需 `writing_rules` 规则（或显式不可用提示），以及一个 `prompt_only` 区块逐条列出当前生效 `rules.yaml` 里全部 `prompt_only` 原文（或 `prompt_only: none in the active rules.yaml`）。命中文本直接来自检查器，本身即为模型可见文案。工具说明要求所有 agent 在交付任何非代码文档前运行本工具并修完所有 error；即时对话回复明确不在范围内。

#### Token 影响

每次调用只为指定文件运行检查器并只返回命中，不回传文件正文；大报告由 20 条命中的渲染上限约束。每次调用还会带上当前生效规则文件的全部完整 `prompt_only` 条目，不受命中上限影响。

#### KV Cache 影响

该调用在对话尾部追加一条工具结果，因此它延长下一次请求可复用的前缀，且不消耗已缓存的 token。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

以下限制描述当前行为。

- **OOXML 检查读取抽取后的文字**：Word、PowerPoint 与 Excel 报告使用抽取文字中的段落与单元格行；版式、对比度、渲染溢出、批注与图片不归本工具管。
- **旧版 Word 与 PDF 不支持**：`.doc`、`.pdf` 及其他未列扩展名会显式失败；请先转成 `.docx`、`.md` 或 `.txt` 等支持格式。
- **包内规则是中文写作规则**：英文文本只由适用于其模式的规则覆盖。
- **用户写作规则不做机检**：`WRITING_RULES.yaml` 的按需规则是自由文本，仅作为模型自检提示返回；检查器不把它们映射成 lint 检查项。
- **纯提示规则不做机检也不设门禁**：生效 `rules.yaml` 的 `prompt_only` 条目完整返回给模型自检，不进入 error、warning 或 info 计数；交付前运行本工具并修完所有 error 仍是给 agent 的指令，不是宿主强制的门禁。
- **只能量文本层**：版式、对比度与渲染溢出仍由其他审计负责。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文：点击展开</summary>

工具拥有参数校验、格式分类、OOXML 抽取、检查器进程调用与报告渲染；检查器与其规则集是可以就地编辑的资产。因此规则的变更随包发布，而不随插件发布。`assets/rules.yaml` 仍是唯一事实源，规则演进与格式支持相互独立。

</details>
