---
kind: upgrade-guide
description: "A released v0 Session whose turn/end error has no code is refused instead of being migrated with a fabricated UNKNOWN code."
---

# A v0 error without a code refuses migration

English | [中文](guide.zh.md)

## Change

The v0-to-v1 conversion used to write `code: "UNKNOWN"` into a `turn/end` error that had no `code` field. The source never recorded that classification, but the migrated log claimed an error coded `UNKNOWN`, and statistics, telemetry, and error handling read it as a real code.

The conversion now refuses such a row with `SessionFormatUnsupportedMigrationError`. The message names the event seq and includes the raw source row, and the error's `cause` carries that row. Opening the Session reports the raw generation path and leaves it unchanged; no `session.v4.jsonl` or `session.v4.jsonl.zstd` successor is published.

Affected: released-v0 Sessions (the earliest alpha generation) whose `turn/end` reason is `{ kind: "error", message }` without `code`, or without the `failure` record that carries a code.

## Migration

1. Open the Session. If migration is refused, the message names the `turn/end` seq and prints the raw row.
2. Keep the v0 generation. Do not edit it: published generations are immutable, and the refusal exists so no invented code enters a successor.
3. To continue the conversation, open it with a release from before this change and let that build migrate it, accepting that the resulting `UNKNOWN` code records no source fact. Otherwise keep the v0 file as historical evidence and start a new Session.
4. Confirm the Session you kept still reports the same refusal and that no `session.v4.*` file appeared beside `session.v0.*`.
