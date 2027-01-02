---
kind: upgrade-guide
description: "Plugins must import currentPresetId from the agent preset subpath and stop importing refresh internals from the plugin entry."
---

# Update preset and refresh imports

English | [中文](guide.zh.md)

## Change

The `@deepseek-ai/dsh-agent` entry no longer exports `currentPresetId`. The reader is available from `@deepseek-ai/dsh-agent/preset`. The `@deepseek-ai/dsh-refresh` entry no longer exports `lintDocument`, `REFRESH_DESCRIPTION`, or the `PROJECT_OVERVIEW_*` constants. The `refresh` tool and its `project_overview` check keep their names and behavior.

## Migration

1. Change the reader import to `import { currentPresetId } from '@deepseek-ai/dsh-agent/preset'`. Keep other agent imports unchanged.
2. Remove imports of the refresh implementation values. Call `refresh` with `item: project_overview` to check the workspace documents. Register custom checks through `ctx.refresh.register`.
3. Build the plugin, switch a blank Session to another preset and check that the reader returns the new preset ID. Call `refresh` with `list: true` and verify that it lists `project_overview`.
