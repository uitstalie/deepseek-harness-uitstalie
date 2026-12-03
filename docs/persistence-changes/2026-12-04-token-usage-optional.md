---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-04-token-usage-optional

English | [中文](2026-12-04-token-usage-optional.zh.md)

## Summary

Makes the persisted token-usage counts optional, so a provider that disclosed no value for one side is recorded as unknown instead of 0.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Existing records remain valid: a stored number still reads as the provider value. New records may omit inputTokens or outputTokens; a reader that needs a count treats the usage as unavailable rather than 0. token-meter skips incomplete samples, session-stats reads only a defined output count, and the SQLite llm_calls derivation skips a call whose usage lacks either count. A stored 0 stays distinguishable from an absent count, so no header version change is needed.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/llm/token-meter/tests/token-usage-projection.spec.ts packages/uitstalie/llm-plus/tests/llm-plus.spec.ts: 57 tests passed (includes the new partial-usage cases). pnpm run typecheck: 5 gates passed.

<a id="dev-note"></a>
## Dev Note

None.
