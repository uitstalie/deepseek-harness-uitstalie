---
kind: upgrade-guide
description: "A V3 Session whose message source names a plugin with no current producer kind is refused, and a V4 generation already carrying the synthetic plugin:<name> kind is reported as damaged history."
---

# An unattributable V3 plugin source refuses migration

English | [中文](guide.zh.md)

## Change

The V3-to-V4 conversion used to rewrite any plugin name missing from its released producer tables as a synthetic source kind `plugin:<name>`. That kind belongs to no installed producer, yet it passed V4 source admission and stayed in the migrated generation, so message attribution became a value nobody owns.

The conversion now refuses such a source with `SessionFormatUnsupportedMigrationError` (`plugin source at seq <n> names "<name>", which has no current producer kind`). Opening the Session reports the raw generation path and leaves it unchanged; no `session.v4.jsonl` or `session.v4.jsonl.zstd` successor is published. The refusal covers messages in `user/message`, `system/message`, `assistant/message`, `tool/result`, `agent/inbox/spliced`, and `session/title-llm-request`.

The conversion also refuses a direct V3 source kind in the retired `plugin:` namespace, so a V3 log cannot produce a new unattributed kind.

`dsh-v0.2.3-alpha.2` shipped the conversion that invented `plugin:<name>`, so an installed Session may already carry that kind in its published V4 generation. Current builds treat such a row as damaged history instead of silently keeping it: native V4 admission and the write path reject the retired `plugin` kind and every `plugin:`-prefixed kind, and opening the Session reports `SessionPersistenceCorruptionError` naming the plugin and the raw log path. The stored generation is left unchanged; no rewrite is attempted. A V3 artifact whose message source already uses a direct `plugin:<name>` kind is refused as unsupported migration and publishes no successor.

Affected: Sessions migrated by alpha.2, or by another build that predates this change, from a V3 plugin attribution absent from the released tables; and V3 artifacts that already contain a direct `plugin:` kind. First-party renames, same-name first-party producers, and `@deepseek-ai/dsh-system-prompt` remain supported. Direct source kinds already written by V4 producers outside the retired namespace are unaffected.

## Migration

1. Open the Session. A V3 refusal names the plugin, the event seq, and the raw log path; a damaged V4 generation names the plugin and the raw log path as damaged history.
2. Keep the source generation. Do not delete or rewrite it; published generations are immutable evidence.
3. For a V3 refusal, use a DSH build whose conversion tables include the producer, or ask the plugin's maintainer to publish a direct producer-owned source kind. A third-party name cannot be repaired locally because the refused source is already durable. A V4 row that already carries `plugin:<name>` is not repaired by a newer table; report the plugin name and the raw log path to its maintainer.
4. Confirm the Session opens and that no `session.v4.*` file appeared next to the refused `session.v3.*` file.
