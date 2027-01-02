---
description: "The branch feature switches: feature.ts names every addition with its build-time and runtime layers, and the feature service answers isEnabled()/isDisabled() for consumers that gate on it."
kind: "package-reference"
---

# @deepseek-ai/dsh-feature

English | [中文](README.zh.md)

## Summary

Use `feature` to turn individual branch features on or off in settings. Each [defined switch](src/feature.ts) defaults to `true` in this distribution. Omitting the `feature` entry disables all switches. An unknown switch prevents the service from loading, and the error lists the accepted names.

Consumers that check `ctx.feature` on each call pick up settings changes without restarting. A runtime setting cannot enable a feature excluded from the build.

## Table of Contents

- [Use this package](#use-this-package)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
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

Native packages import the shared branch constants from `@deepseek-ai/dsh-feature/constant`: prompt section orders, section names, the default subject, the always-visible tool baseline, optional bundle rows, the default presets, the Workspace and Agent role literals, and the branch service names (`feature` and `systemEnvironment`). That module is pure TypeScript with no Node or Cordis runtime import, so build-time and client consumers can share the same definitions.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

None.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
