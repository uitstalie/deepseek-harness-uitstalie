---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-03-branch-source-variants

[English](2026-12-03-branch-source-variants.md) | 中文

## 概述

记录本分支合并后的持久化面：仅日志的 `agent/tool-pair-drop` 事件，以及 `MessageSourceMap` 现可携带的分支自有消息来源变体（`memory`、`persona-state`、`director-note`）。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-03-branch-source-variants
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-24-session-auto-resume-source"
    after: "28e2bd8a5aefe41bc8453a6fa62bb0b2e41fef6daade2ce934285ee0502a3b84"
    decision: same-version
  - root: "event:agent/tool-pair-drop"
    previous: null
    after: "2ace3f17166a75d574c7ab9fa8a4d55e9d5e14dd07ac17eb2bb3bf8d10194226"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-24-session-auto-resume-source"
    after: "283d44b1485f6a073b1a385a4163f25188b666251f879c56155eb045aa34e06c"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-24-session-auto-resume-source"
    after: "59b6fbf6788b36b8fb0e5cc2ecea3eca36a67d8d51cf7b90ed3b9a30fcf86fd4"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-24-session-auto-resume-source"
    after: "fe9bb960b7d2006d432e85904201ce9d23de49d02502ad6fb9fa1be97ccdedc7"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

`agent/tool-pair-drop` 是新增的仅日志事件，没有 surface 操作：不认识它的读取方会落到 `SessionEventMap` 分支的默认路径，它具名的工具结果仍如实保留在日志中。`MessageSourceMap` 是可合并扩展的映射，三个新来源种类是可选变体，已发布的读取方会把消息来源当作未知种类，而不是拒绝该消息。既有字段、判别标签与事件都没有删除或收窄，因此会话格式版本仍为 V4，既有日志在两个方向上保持可读。

<a id="verification"></a>
## 验证

[工具配对循环测试](../../packages/core/agent-loop/tests/tool-pairing-loop.spec.ts)覆盖丢弃事件与被重建的请求。[记忆通知测试](../../packages/uitstalie/memory/tests)与 persona-card 来源测试覆盖新的来源变体，[canonical envelope 测试](../../packages/core/session-store/tests/canonical-envelopes.spec.ts)会拒绝非法的来源值。`pnpm run verify-persistence-changes` 报告的未确认根为空。

<a id="dev-note"></a>
## 开发备注

无。
