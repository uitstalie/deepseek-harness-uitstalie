# @deepseek-ai/dsh-tool-writing-lint

[English](README.md) | 中文

面向模型的 `writing_lint` 工具：用包内零依赖检查器扫描文件，返回逐文件的计数与机器可读命中。

## 使用本包

把插件挂在工具注册表旁边；它注入 `tools`，为当前作用域注册一个工具。

```yaml
- name: '@deepseek-ai/dsh-tool-writing-lint'
```

调用 `writing_lint`：`files`（必填的路径数组）、可选 `rules`（`rules.yaml` 路径，缺省用包内规则）、可选 `noInfo`。结果是 `totalErrors` 与逐文件的 `counts`、`hits`。有 error 时仍正常返回结构；只有参数非法或规则不可读才拒绝。

检查器以 `assets/lint-text.mjs` 与 `assets/rules.yaml` 随包发布；工具用当前 Node 二进制执行它并解析 `--json` 输出，因此本包不含规则、不引第三方依赖。

## 模型体验

### 模型看到什么

工具返回结构化报告与一段紧凑文本摘要：总 error 数、每个文件的计数，以及最多 20 条非 info 命中。命中文本直接来自检查器，本身即为模型可见文案。

### Token 影响

每次调用只为指定文件运行检查器并只返回命中，不回传文件正文；大报告由 20 条命中的渲染上限约束。

## 已知限制

- 检查器会把 `--rules <path>` 的值当成另一个输入文件，因此自定义规则通过每次调用复制检查器与该文件到临时目录来生效。
- 包内规则是中文写作规则；英文文本只由适用于其模式的规则覆盖。
- 只能量文本层；版式、对比度与渲染溢出仍由其他审计负责。
