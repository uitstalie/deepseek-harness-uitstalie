---
description: "The branch feature switches: feature.ts names every addition with its build-time and runtime layers, and the feature service answers isEnabled()/isDisabled() for consumers that gate on it."
kind: "package-reference"
---

# @deepseek-ai/dsh-feature

English | [中文](README.zh.md)

## Summary

`feature` owns the branch's live feature switches. `src/feature.ts` is the single definition point: each name carries its build-time layer, its runtime default, and its settings key. The service publishes the runtime layer as `ctx.feature.<name>.isEnabled()` / `.isDisabled()`. Every runtime default is `true` in this distribution, and `FeatureService.Config` reads them from the definitions, so a default changes once. Omitting the `feature` entry reads as all-disabled; setting one to `false` restores upstream. Only switches with a real consumer are defined: `softToolPolicy` gates the file-tool soft-policy bridge, `agentInstructions` gates the registered agent-context sources and the native baseline API published to the plus loader, `toolPairRepair` gates the request-local tool-pair repair before provider calls, `compactionUnload` gates the closed-turn tool-result unloading pass, `signalDiscipline` gates the harness-owned hard-boundary and signal-discipline prompt sections, `workspaceRole` gates the durable Workspace role for Agent role, the commander default preset, the durable role writes, and the client projection, `subagentPresetDefault` gates the subagent-slim default and empty-allowlist selection in the delegated-agent tool, `headlessPolicy` gates the headless `--policy` flag and config field, `alwaysVisibleTools` gates the always-visible tool baseline every preset face adds, `workspaceDecisionSeam` gates the decision-ledger seam consulted by delegated Agents and closed-turn unloading, `workspaceDispatchRelations` gates dispatch-relation authorization for cross-workspace Session reads, `workspaceStorageMirror` gates the per-domain storage mirror seam, `sessionIndexStatus` gates the background session-search index build and its status report, `providerDeveloperInstructions` gates keeping non-tool developer instructions on routes without tool updates, `sessionSearchDefaultBundle` gates the session-search optional bundle selected by default in shipped profile templates, and `systemReminderFence` gates neutralizing system-reminder delimiters in contributed runtime-context text.

Consumers resolve the service when they gate (`featureEnabled(ctx, name)`), so editing the feature entry in settings takes effect without restarting them; a missing service reads as disabled, and the build-time layer wins.

## Table of Contents

- [Use this package](#use-this-package)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Mount the service from a bundle layer and gate branch additions on it:

```ts
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-feature'

declare const ctx: Context

if (ctx.feature.isEnabled('softToolPolicy')) {
  // branch-only work
}
```

Consumers that must skip registration entirely return from `apply` when the feature is disabled; call sites inside a tool gate per call. The build-time layer is `FEATURES[name].built`: a build without the feature ships no code for it, so `isEnabled()` is `false` regardless of settings.

Native packages import the shared branch constants from `@deepseek-ai/dsh-feature/constant`: prompt section orders, section names, the default subject, the always-visible tool baseline, optional bundle rows, the default presets and unload defaults, the Workspace and Agent role literals, and the branch service names (the feature switch, baseline agent-instruction API, `.dsh` store, system environment, decision ledger, and dispatch relations). That module is pure TypeScript with no Node or Cordis runtime import, so build-time and client consumers can share the same definitions.

## Known Limitations and Deferred Work

None.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
