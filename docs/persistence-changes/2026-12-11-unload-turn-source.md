---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-11-unload-turn-source

English | [中文](2026-12-11-unload-turn-source.zh.md)

## Summary

Records the two attribution-only message source kinds this branch adds to `MessageSourceMap`: `unload-turn`, written by the compaction unload segment, and `session-auto-resume`, written by startup resumption. Both declarations now carry `@persistenceAttribution`, so the generated schema classifies them as same-version additions.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-11-unload-turn-source
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-03-branch-source-variants"
    after: "7cc4ba7d84384edcaed7da546efd26080bb0bf8745af68354ae5b1f2cf9f7303"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-03-branch-source-variants"
    after: "eb8a1d0d28e556becb18c917b6671a9464a3b99cc6bd1ba6e650771bb6aedfc5"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-03-branch-source-variants"
    after: "ca52069f5439906f36dc861d49c5b3dfa1419f2f064bd662a9617ece91d7ecc3"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-03-branch-source-variants"
    after: "45538cd9a4a8cbcf51d687b2efb6f13e1d6663af9aac823dab68c5e235c93acb"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

`MessageSourceMap` is merge-extensible, so both kinds are new optional alternatives rather than a change to an existing field, discriminator, or event. A reader that does not know a kind preserves the message, its source JSON metadata, and its derived content without the producer; the producer itself may inspect its own kind to avoid repeating work (the unload segment skips a turn it already unloaded, and the resumption continuation is recognized as its own). No prior log loses meaning in this build, and an older build keeps the unknown source opaque instead of rejecting the message, so the Session format version stays V4.

<a id="verification"></a>
## Verification

`pnpm exec vitest run packages/compaction/compaction-basic/tests/unload-turns.spec.ts packages/experimental/session-auto-resume/tests/service.host.spec.ts` passed 61 tests. `pnpm run gen-persistence-catalog` regenerated the catalog and schema inventory from the annotated declarations, and `pnpm run verify-persistence-changes` reports no unacknowledged root.

<a id="dev-note"></a>
## Dev Note

None.
