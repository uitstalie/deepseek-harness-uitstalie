---
description: "The branch feature switches: feature.ts names every addition with its build-time and runtime layers, and the feature service answers isEnabled()/isDisabled() for consumers that gate on it."
kind: "package-reference"
---

# @deepseek-ai/dsh-feature

English | [中文](README.zh.md)

## Summary

`feature` owns the branch's feature switches. `src/feature.ts` is the single definition point: each name carries its build-time layer, its runtime default, and its settings key. The service publishes the runtime layer as `ctx.feature.<name>.isEnabled()` / `.isDisabled()`. Every runtime default is `true` in this distribution, and `FeatureService.Config` reads them from the definitions, so a default changes once. Omitting the `feature` entry reads as all-disabled; setting one to `false` restores upstream.

Consumers resolve the service when they gate (`featureEnabled(ctx, name)`), so editing the feature entry in settings takes effect without restarting them; a missing service reads as disabled, and the build-time layer wins.

## Table of Contents

- [Use this package](#use-this-package)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Mount the service from a bundle layer and gate branch additions on it:

```ts
import type { Context } from '@deepseek-ai/cordis'
import { featureEnabled } from '@deepseek-ai/dsh-feature'

declare const ctx: Context

if (featureEnabled(ctx, 'softToolPolicy')) {
  // branch-only work
}
```

Consumers that must skip registration entirely return from `apply` when the feature is disabled; call sites inside a tool gate per call. The build-time layer is `FEATURES[name].built`: a build without the feature ships no code for it, so `isEnabled()` is `false` regardless of settings.

## Known Limitations and Deferred Work

- `workspaceSlots` is a client-side feature; the host service cannot gate a client plugin, so that switch is defined but not wired yet.
- `writableRoots`, `sandboxSoftPolicy`, and `bashGuards` have no branch-local code in the current tree; their switches exist for the additions that will land behind them.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
