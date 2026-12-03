---
kind: upgrade-guide
description: "A V3 Session whose message source names a plugin with no current producer kind is refused instead of being migrated with an invented source kind."
---

# An unattributable V3 plugin source refuses migration

English | [中文](guide.zh.md)

## Change

The V3-to-V4 conversion used to rewrite any plugin name missing from its released producer tables as a synthetic source kind `plugin:<name>`. That kind belongs to no installed producer, yet it passed V4 source admission and stayed in the migrated generation, so message attribution became a value nobody owns.

The conversion now refuses such a source with `SessionFormatUnsupportedMigrationError` (`plugin source at seq <n> names "<name>", which has no current producer kind`). Opening the Session reports the raw generation path and leaves it unchanged; no `session.v4.jsonl` or `session.v4.jsonl.zstd` successor is published. The refusal covers messages in `user/message`, `system/message`, `assistant/message`, `tool/result`, `agent/inbox/spliced`, and `session/title-llm-request`.

Affected: V3 Sessions written by a plugin that attributed messages with a name absent from the released conversion tables (first-party renames, same-name first-party producers, and `@deepseek-ai/dsh-system-prompt` remain supported). Direct source kinds already written by V4 producers are unaffected.

## Migration

1. Open the Session. If migration is refused, the message names the plugin, the event seq, and the raw log path.
2. Keep the source generation. Do not delete or rewrite it; published generations are immutable evidence.
3. Use a DSH build whose conversion tables include the producer, or ask the plugin's maintainer to publish a direct producer-owned source kind. A third-party name cannot be repaired locally because the refused source is already durable.
4. Confirm the Session opens and that no `session.v4.*` file appeared next to the refused `session.v3.*` file.
