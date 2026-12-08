---
kind: upgrade-guide
description: "Loader 行可声明 `required: false`，让有意省略必需启动能力的组合仍能启动。"
---

# 用 `required: false` 让组合有意省略必需启动项

[English](guide.md) | 中文

## 变更

只要组合声明了下列行，启动审计就把这些 id 视为必需：`agent-loop`、`webserver`、`web-runtime`、`modules`、`connection`、`headless-runner`、`acp`、`sdk-jsonrpc-server`。必需行被禁用或缺失时，整个启动被拒绝并报 `startup failed: 1 required plugin did not activate`，即使该 profile 是有意不提供这项能力——测试 profile 禁用 `headless-runner`，因为它的驱动自己启动应用并驱动 Agent。

Loader 行现在可以声明 `required: false`。审计只在该组合中略过这个 id；未带覆盖的行所在组合里，该 id 仍然必需；存在但始终未激活的必需行仍会拒绝启动。随包发布的 profile 模板不使用该覆盖。

受影响：profile 与 `--patch` 覆盖层 `cordis.patch.yml` 的作者，以及不带 CLI runner 启动应用的测试组合。

## 迁移

1. 如果组合有意禁用上述某个 id，在声明该行的位置加上覆盖：

   ```yaml
   - id: headless-runner
     disabled: true
     required: false
   ```

2. 只在能力确实被有意省略时添加。没有覆盖时该 id 仍然必需，行一旦回退为禁用就会启动失败。
3. 启动 `dsh`，确认启动继续，且启动诊断不再点名该 id。
4. 行恢复激活后移除覆盖，让之后的意外禁用立即失败。
