---
kind: upgrade-guide
description: "Shell terminal cards now read a persisted exit status; cards for results recorded before this change keep the marker text in the output and show no exit pill."
---

# Terminal cards read the persisted exit status

English | [中文](guide.zh.md)

## Change

The Web terminal card recovered a shell result's exit status by parsing the trailing `[exit code: N]` or `[killed by signal: X]` line out of the model-facing text. The model-facing text was the only record of that status, so any rewording of the marker silently changed the card.

`bash` and `pwsh` foreground results now project `{ output, exitCode }` (or `{ signal }`) into the result's persisted `meta`, and the card reads those fields: the recorded output body plus an exit-status pill. No Session-format version changes; `meta` is an existing opaque tool-result field, and the model-facing text is unchanged.

Affected: the Web terminal card for a shell result recorded before this change. Such a result has no structured status, so its card now shows the recorded text verbatim — the trailing marker remains visible in the output — and no exit pill. New results are unchanged in appearance. Host terminal presenters keep parsing the marker for historical results.

## Migration

1. No action for new runs: a foreground `bash` or `pwsh` call shows the same card as before.
2. For an older Session, read the exit status from the trailing `[exit code: N]` or `[killed by signal: X]` line in the card's output; the pill is absent because the status was never recorded structurally.
3. To get the pill for that command, run it again in a new turn. Do not rely on the card to reconstruct old exit statuses.

See the [shell tool contract](../../../../packages/shell/tool-bash/README.md) for the result metadata.
