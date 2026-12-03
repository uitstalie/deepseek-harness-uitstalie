---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-04-token-usage-optional

[English](2026-12-04-token-usage-optional.md) | 中文

## 概述

将持久化的 token 用量计数改为可选：provider 未披露某一侧时记录为未知，而不是 0。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-04-token-usage-optional
baseline: false
changes:
  - root: "event:assistant/attempt"
    previous: "2026-11-18-remove-critical-event-marker"
    after: "9899a7872b9d19c6f180d81a4f6295e612bb29a5113bd568928f8373653c9038"
    decision: same-version
  - root: "event:assistant/message"
    previous: "2026-11-18-remove-critical-event-marker"
    after: "166dc3d80bbfe07b8fae79c2933197be252c471ed137addde1869eab7e3218eb"
    decision: same-version
  - root: "event:compaction/summary"
    previous: "2026-11-18-remove-critical-event-marker"
    after: "f2b6cc2a80379428ed9d19d3a4828afd457297d62e0347da04b4e171fa10a40a"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录仍然有效：存下来的数字仍按 provider 值读取。新记录可以省略 inputTokens 或 outputTokens；需要计数的读取方把该用量视为不可用而不是 0。token-meter 跳过不完整样本，session-stats 只读取已定义的 output 计数，SQLite 的 llm_calls 派生会跳过缺少任一计数的调用。存下来的 0 与缺席的计数仍可区分，因此不需要提升 header 版本。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/llm/token-meter/tests/token-usage-projection.spec.ts packages/uitstalie/llm-plus/tests/llm-plus.spec.ts：57 个测试通过（含新增的不完整用量用例）。pnpm run typecheck：5 个门通过。

<a id="dev-note"></a>
## 开发备注

无。
