---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-03-branch-source-variants

English | [中文](2026-12-03-branch-source-variants.zh.md)

## Summary

Records the branch's merged persistence surface: the log-only `agent/tool-pair-drop` event and the branch-owned message source variants (`memory`, `persona-state`, `director-note`) that `MessageSourceMap` now carries.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

`agent/tool-pair-drop` is a new log-only event with no surface operation: a reader that does not know it falls through the `SessionEventMap` switch, and the truthfully logged tool result it names stays in the log. `MessageSourceMap` is merge-extensible, so the three new source kinds are optional variants that a released reader treats as unknown sources instead of rejecting the message. No existing field, discriminator, or event was removed or narrowed, so the Session format version stays V4 and readers remain compatible in both directions for existing logs.

<a id="verification"></a>
## Verification

[Tool-pairing loop tests](../../packages/core/agent-loop/tests/tool-pairing-loop.spec.ts) cover the drop event and the reconstructed request. [Memory notice tests](../../packages/uitstalie/memory/tests) and the persona-card source tests cover the new source variants, and [canonical-envelope tests](../../packages/core/session-store/tests/canonical-envelopes.spec.ts) reject an invalid source. `pnpm run verify-persistence-changes` reports no unacknowledged root.

<a id="dev-note"></a>
## Dev Note

None.
