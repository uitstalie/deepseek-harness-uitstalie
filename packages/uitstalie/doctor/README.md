---
description: "Read-only host doctor diagnostic for the self-developed plugin bundles behind the /doctor command."
kind: "package-reference"
---

# @deepseek-ai/dsh-doctor

English | [中文](README.zh.md)

## Summary

`dsh-doctor` checks the health of the self-developed plugin bundles and exposes one read-only core through the human `/doctor` host command. It is not a model tool and carries no rules. The report covers each bundle's installation, selection, and live enablement, every registered generic contribution and its state or failure summary, dependency blocks or missing entries, and stale legacy `dafeiyu.capabilities` keys. It never writes configuration, repairs a plugin, rebuilds a contribution, or returns credentials or configured values. The FWK core bundle mounts it; disabling that bundle withdraws the command, and enabling it restores it.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The FWK core bundle inserts the `doctor` row after the `dafeiyu` organizer. It needs `ctx.dafeiyu`; it reads `ctx.pluginManager` when composed and registers `/doctor` when `ctx.commands` exists.

Type:

```text
/doctor
```

The command returns the structured report's formatted text with `kind: 'success'` when healthy and `kind: 'error'` when any issue exists. The text begins `Doctor: healthy — no issues found.` when nothing is wrong, lists every bundle with its `installed`, `selected`, `enabled`, and `availability` facts, every registered contribution with its state and failure summary, and every issue with its severity, code, subject, and message.

The shared report has this structure:

```text
{
  healthy: boolean
  bundles: [{ name, installed: 'yes' | 'no' | 'unknown', selected: 'yes' | 'no' | 'unknown',
              enabled: 'yes' | 'no' | 'unknown', availability, healthy, error? }]
  contributions: [{ id, state: 'starting' | 'active' | 'failed' | 'stopped', failure? }]
  issues: [{ severity: 'error' | 'warning' | 'info', code, subject, message }]
}
```

Bundles are sorted by name, contributions by id, and issues by severity rank, code, subject, and message. `healthy` is true only when `issues` is empty. The checked bundles are the eight self-developed bundle packages: FWK core, home-backup, memory, models, personality, token-calculator, workspace, and writing-lint.

Legacy configuration: a profile that still contains `dafeiyu.capabilities.<id>.enabled` starts normally. The organizer ignores and reports those keys; doctor lists each as `legacy-capability-config` by key name. The value under the key is never returned. Remove `dafeiyu.capabilities` from the profile and use the Plugins page or each plugin's own settings instead.

## Understand the implementation

`src/core.ts` owns `collectDoctorReport(ctx)` and `formatDoctorReport(report)`. It reads `ctx.dafeiyu.status()`, `ctx.dafeiyu.legacyConfig()`, and, when mounted, `ctx.pluginManager.listBundles({ names })` plus `ctx.pluginManager.listPlugins()`. A missing plugin manager or an unreadable plugin inventory becomes an explicit issue, never a guessed healthy state. A bundle that is not selected is `bundle-disabled`; one with no reported record is `bundle-missing`; a `bundle-requires` management error is `bundle-dependency-blocked`; a selected bundle row with no live entry, disabled, failed, or not active is reported with its own issue code. Contribution `failed`, `starting`, and `stopped` states are reported with their summaries.

`src/command.ts` defines `/doctor`; `src/index.ts` registers the command when `ctx.commands` is present. There is no model tool registration and no tool schema. The core calls no mutating plugin manager method, no contribution rebuild, and no filesystem write.

## Model Experience

None, as the package registers no tool, prompt section, context source, or session message; the human command result stays outside model requests.

#### KV Cache effect

None. The package adds no prompt or tool surface.

## Known Limitations and Deferred Work

- **Bundle list is fixed** — the core knows the eight shipped self-developed bundle package names; a new self-developed bundle must be added to `SELF_DEVELOPED_BUNDLES`.
- **Live enablement needs the plugin manager** — without `pluginManager` the bundle states are reported `unknown` with an explicit issue rather than inferred.
- **No automatic repair** — the diagnostic only reports; the user removes stale configuration or fixes the disabled or failed plugin.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The diagnostic core is deliberately read-only and feature-agnostic. It reads the organizer snapshot and plugin-manager facts; adding a self-developed bundle means extending `SELF_DEVELOPED_BUNDLES`.

</details>
