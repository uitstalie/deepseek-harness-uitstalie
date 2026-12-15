---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-25-latest-reminder-source

English | [中文](2026-11-25-latest-reminder-source.zh.md)

## Summary

Records the date, weekday, platform, and language line that the chat preset appends behind user input.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-25-latest-reminder-source
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-11-unload-turn-source"
    after: "0940c66e09ffbd44bcbe7a2fc0ae35c77621f8cccef0f1cc70370bef96473149"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-11-unload-turn-source"
    after: "822028644b50df3d5e0c3a780a0d71c71559e34b548b5177017602b5790e5e43"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-11-unload-turn-source"
    after: "baf98f851fcf79c2f55dd19bbb61decd41bbcb0d0d22f4003fdb0e83b6a2ffd4"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-11-unload-turn-source"
    after: "0505fbbe0071e8fca5b1001ef68ccadf48338af6bb793f3c3d2e42ea31b36c4e"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The latest-reminder source adds a discriminator variant without changing existing message payloads. Released V4 readers preserve unknown producer source metadata and message content; current readers continue to accept existing sources. The line is advisory user-role context in the snapshot form that time-context already uses, not a new control event, so the Session format version remains unchanged.

<a id="verification"></a>
## Verification

The latest-reminder unit and headless Loader tests cover the recorded source and text: 14 unit tests and 1 composition test passed. The chat-preset Web snapshot replays a Session that holds one such record: 3 tests passed.

<a id="dev-note"></a>
## Dev Note

None.
