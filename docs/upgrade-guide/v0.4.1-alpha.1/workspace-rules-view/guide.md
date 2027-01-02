---
kind: upgrade-guide
description: "FWK core removes the branch .dsh store, workspace_index tools, and extra instruction layer while retaining native AGENTS.md injection and refresh."
---

# FWK core removes the branch workspace layers

English | [中文](guide.zh.md)

## Change

FWK core no longer mounts `store-atom`, `tool-dsh-store`, or `agent-instructions-plus`. The `ctx.dshStore` service, `manage_rules`, `manage_skills`, and `workspace_index` tools are unavailable, and FWK no longer appends `.dsh/rules` to requests. The earlier `ui-tool-dsh-store` row, `fwkCore.dsh` slot, and `remote.dshStore.listRules` / `remote.dshStore.readRule` methods are also unavailable. Native `AGENTS.md` injection remains provided by [`dsh-agent-instructions`](../../../../packages/context/agent-instructions/README.md), `refresh` remains available for read-only document validation, and `ctx.systemEnvironment` is the unified branch source for host facts.

## Migration

1. Remove the three retired rows, the earlier `ui-tool-dsh-store` row, `fwkCore.dsh` slot registrations, and `remote.dshStore.listRules` / `remote.dshStore.readRule` calls from custom profiles, patches, and clients. Remove custom references to `feature.agentInstructions`, the old `ctx.agentInstructionsApi`, and `ctx.agentContextSources`. Also remove imports or calls to `ctx.dshStore`, `manage_rules`, `manage_skills`, and `workspace_index`.
2. Keep workspace guidance as ordinary `AGENTS.md` and `.dsh/workspace/` documents. Use ordinary file tools to edit them, then call `refresh` with `item: project_overview` to validate the current files; do not recreate `.dsh/rules` injection.
3. Keep the native `dsh-agent-instructions` row for automatic `AGENTS.md` loading. Change branch consumers that need platform, path, environment, home-directory, or local-username facts to inject `ctx.systemEnvironment`; `refresh_global` uses that username to bind candidates to the local user.
4. Start the updated profile and confirm `refresh list` is available, `project_overview` validates the workspace documents, and no `manage_rules`, `manage_skills`, or `workspace_index` tool is registered.
