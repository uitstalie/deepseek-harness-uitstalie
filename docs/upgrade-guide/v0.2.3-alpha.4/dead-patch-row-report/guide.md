---
kind: upgrade-guide
description: "Boot reports every profile patch row whose target id is absent from the composed tree, naming the row, its plugin, and the layer it came from."
---

# A patch row that matches no composed entry is reported

English | [中文](guide.zh.md)

## Change

A `- id:` row in `cordis.patch.yml` patches an existing entry. When the target was gone — a retired plugin, or a row for a package the profile never installed — the patch application only warned per row and continued, so the running tree silently lacked the row while the file still read as configured. The desktop profile carried `jira-agent` and `jira-service` rows for two days without anyone seeing that they did nothing.

Boot now composes the profile in layer order and writes one stderr line for every row whose target id is absent from the entries composed before it, naming the row, the plugin it declares, and the layer:

```text
dsh: patch row "jira-agent" (@scope/jira) matches no composed entry (layer 2: desktop-app)
```

`plugin_manager` reports the same rows as warnings when it reloads a profile. The rows are diagnostics: boot continues, and a dead row still changes nothing. Insert rows are exempt because they introduce their own ids.

Affected: authors of profile and bundle `cordis.patch.yml` files, especially rows for retired plugins and overlays that target rows another bundle removed.

## Migration

1. Start `dsh` and read the reported rows; each line names the id, the declared plugin, and the layer that holds the row.
2. Delete the row when its plugin is retired, or change its `id` to the entry that still exists. An insert row that should add the entry is a different change: `insert:` creates a row, `- id:` patches one.
3. Start `dsh` again and confirm no `matches no composed entry` line remains for that layer.
