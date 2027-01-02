---
kind: upgrade-guide
description: "FWK core removes the workspace rules viewer and its read-only remote methods."
---

# Workspace rules viewer removal

English | [中文](guide.zh.md)

## Change

FWK core removes the `ui-tool-dsh-store` row, the sidebar Rules menu item and the `.dsh` form on the bundle page. The `fwkCore.dsh` slot and the `remote.dshStore.listRules` and `remote.dshStore.readRule` methods are unavailable. The instruction loader still reads workspace rules.

## Migration

1. Remove references to `@deepseek-ai/dsh-client-ui-tool-dsh-store` and its row from custom profiles and patches. Remove client registrations for the slot and calls to the two methods.
2. Open `.dsh/rules/` to read rule files. Set `ensureRoot` on `store-atom` if you need to control automatic directory creation.
3. Start the updated profile. Check that the Plugins page lists FWK core without the viewer and that `manage_rules` can list the workspace rules.
