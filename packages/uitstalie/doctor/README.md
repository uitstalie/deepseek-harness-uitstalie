---
description: "Read-only doctor diagnostic for the self-developed plugin bundles: one structured health report behind the doctor agent tool and the /doctor command."
kind: "package-reference"
---

# @deepseek-ai/dsh-doctor

English | [中文](README.zh.md)

## Summary

`dsh-doctor` checks the health of the self-developed plugin bundles and exposes one shared read-only core through the agent-callable `doctor` tool and the human `/doctor` command. The report covers each bundle's installation, selection, and live enablement, every registered generic contribution and its state or failure summary, dependency blocks or missing entries, and stale legacy `dafeiyu.capabilities` keys. It never writes configuration, repairs a plugin, rebuilds a contribution, or returns credentials or configured values. The FWK core bundle mounts it; disabling that bundle withdraws both entries, and enabling it restores them.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The FWK core bundle inserts the `doctor` row after the `dafeiyu` organizer. It needs `ctx.dafeiyu` and `ctx.tools`; it reads `ctx.pluginManager` when composed and registers `/doctor` when `ctx.commands` exists.

From the agent side, call the `doctor` tool with no arguments:

```text
doctor()
```

From the human side, type:

```text
/doctor
```

Both entries return the same report. The tool's canonical value is the structured report and its rendered text is the formatted report; `/doctor` returns that same formatted text with `kind: 'success'` when healthy and `kind: 'error'` when any issue exists. The text begins `Doctor: healthy — no issues found.` when nothing is wrong, lists every bundle with its `installed`, `selected`, `enabled`, and `availability` facts, every registered contribution with its state and failure summary, and every issue with its severity, code, subject, and message.

Healthy output looks like:

```text
Doctor: healthy — no issues found.

Bundles (8):
  [ok] @deepseek-ai/dsh-uitstalie-fwk-core: installed=yes, selected=yes, enabled=yes, availability=profile
  ...

Contributions (5):
  [active] doctor
  ...

Issues: none.
```

When something is wrong, the header reports the issue count and each issue names its code and subject, for example `[error] contribution-failed (broken): Contribution "broken" failed: ...`, `[warning] bundle-disabled (name): ...`, `[error] bundle-dependency-blocked (name): ...`, or `[warning] legacy-capability-config (dafeiyu.capabilities.memory): ...`.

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

`src/tool.ts` defines the `doctor` tool with an empty parameter schema and the report's JSON output schema; `src/command.ts` defines `/doctor`; `src/index.ts` registers the tool through one generic `ctx.dafeiyu.register({ id: 'doctor', create })` contribution with `minRole: 'agent'` and registers the command when `ctx.commands` is present. Both handlers call `collectDoctorReport(ctx)`; there is no second check implementation. Tool registration follows the organizer's host tool face, so a preset `tool-face` can hide `doctor` like any other host-registered tool.

The core calls no mutating plugin manager method, no contribution rebuild, and no filesystem write. It is independent of whether the inspected feature plugins are enabled: it only needs the organizer, the plugin manager (optional), and the tool/command services that host it.

## Model Experience

### The `doctor` tool

#### What the model sees

The tool declaration `doctor` with an empty parameter object and a description stating that it is a read-only health diagnostic for the self-developed plugin bundles. A call returns the formatted report as text and the structured report as the canonical value.

#### Token effect

The tool declaration adds a fixed schema to every agent role at or above `agent` that the host tool face exposes; the default preset sees it. A call returns the compact report text; no prompt section is added.

#### KV Cache effect

The tool schema is stable and contributes to the tool prefix. Call results appear only in the conversation after a call.

## Known Limitations and Deferred Work

- **Bundle list is fixed** — the core knows the eight shipped self-developed bundle package names; a new self-developed bundle must be added to `SELF_DEVELOPED_BUNDLES`.
- **Live enablement needs the plugin manager** — without `pluginManager` the bundle states are reported `unknown` with an explicit issue rather than inferred.
- **No automatic repair** — the diagnostic only reports; the user or agent removes stale configuration or fixes the disabled or failed plugin.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The diagnostic core is deliberately read-only and feature-agnostic. It reads the organizer snapshot and plugin-manager facts; adding a self-developed bundle means extending `SELF_DEVELOPED_BUNDLES`.

</details>
