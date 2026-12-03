---
kind: upgrade-guide
description: "A damaged v2 or v3 Session generation is reported as corruption instead of being migrated from the prefix before the bad row."
---

# A damaged historical generation is refused, not migrated lossily

English | [中文](guide.zh.md)

## Change

Migrating a v2 or v3 generation used `recovery: 'recoverable'`: when the released decoder refused a committed row, it kept the rows before it and the migration published a successor that silently lacked that row and every row after it. The JSONL byte accounting also advanced past the refused row.

Migration now stops at that row. The Session fails with `SessionPersistenceCorruptionError` naming the raw generation path, the source file stays byte-identical, and no `session.v4.jsonl` or `session.v4.jsonl.zstd` successor is published. A recoverable decoder still scans past its first refusal so a later structural refusal can be reported, but it yields no inherited cut and no caller may treat the shortened prefix as a complete artifact. A torn final line or frame is still a torn tail, not corruption.

Affected: v2 and v3 `session.v*.jsonl` / `session.v*.jsonl.zstd` generations that contain a complete malformed row (a newline-terminated row, or a row inside a complete Zstandard frame). Sessions whose only damage is an unterminated final fragment are unaffected.

## Migration

1. Open the Session. A refusal names the raw generation path; no successor file appears beside it.
2. Keep the source generation. The refusal does not repair, truncate, or rewrite it.
3. If the session must be recovered, use a release from before this change and accept that its migrated successor omits the refused row and its suffix; otherwise keep the v2/v3 file as evidence and start a new Session.
4. Confirm the retained Session still reports corruption and that `session.v4.*` does not exist for it.
