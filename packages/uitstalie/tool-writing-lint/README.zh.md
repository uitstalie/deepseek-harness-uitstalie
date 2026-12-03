---
description: "面向模型的 writing_lint 工具：用包内零依赖检查器扫描指定文件，返回逐文件计数与机器可读命中。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-writing-lint

[English](README.md) | 中文

## 概述

`dsh-tool-writing-lint` 注册 `writing_lint` 工具：用包内零依赖检查器扫描调用方指定的文件，返回逐文件的 error、warning、info 计数与机器可读命中。检查器与其规则集随包发布，因此该工具不需要第三方依赖，也不需要网络。有 error 不会让调用失败：带问题的报告照常返回，只有参数非法或规则集不可读才拒绝。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发者注记](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

把插件挂在工具注册表旁边；它注入 `tools`，为当前作用域注册一个工具。

```yaml
- name: '@deepseek-ai/dsh-tool-writing-lint'
```

调用 `writing_lint`：`files`（必填的路径数组）、可选 `rules`（`rules.yaml` 路径，缺省用包内规则）、可选 `noInfo`。结果是 `totalErrors` 与逐文件的 `counts`、`hits`。

检查器以 `assets/lint-text.mjs` 与 `assets/rules.yaml` 随包发布；工具用当前 Node 二进制执行它并解析 `--json` 输出，因此本包不含规则、不引第三方依赖。

<a id="model-experience"></a>
## 模型体验

### 检查报告

#### 模型看到什么

工具返回结构化报告与一段紧凑文本摘要：总 error 数、每个文件的计数，以及最多 20 条非 info 命中。命中文本直接来自检查器，本身即为模型可见文案。

#### Token 影响

每次调用只为指定文件运行检查器并只返回命中，不回传文件正文；大报告由 20 条命中的渲染上限约束。

#### KV Cache 影响

该调用在对话尾部追加一条工具结果，因此它延长下一次请求可复用的前缀，且不消耗已缓存的 token。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

以下限制描述当前行为。

- **自定义规则集按调用复制**——检查器会把 `--rules <path>` 的值当成另一个输入文件，因此自定义规则集通过每次调用复制检查器与该文件到临时目录来生效。
- **包内规则是中文写作规则**——英文文本只由适用于其模式的规则覆盖。
- **只能量文本层**——版式、对比度与渲染溢出仍由其他审计负责。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

工具拥有参数校验、检查器进程调用与报告渲染；检查器与其规则集是可以就地编辑的资产。因此规则的变更随包发布，而不随插件发布。

</details>
