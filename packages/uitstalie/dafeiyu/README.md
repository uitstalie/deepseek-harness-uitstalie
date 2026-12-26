---
description: "Host-side contribution organizer: generic contribution registry, per-agent wiring, completed-turn dispatch, failure isolation, reload cleanup, and a read-only health snapshot."
kind: "package-reference"
---

# @deepseek-ai/dsh-dafeiyu

English | [中文](README.zh.md)

## Summary

`dafeiyu` is the host-side organizer for generic plugin contributions. It owns the contribution registry, host tool registration, per-agent prompt wiring, completed-turn dispatch, failure isolation, reload cleanup, disposal, and the read-only `status()` and `legacyConfig()` queries. It has no user-facing capability gate, no capability-list metadata, no enable switches, and no feature-specific rules: each provider decides from its own plugin configuration and lifecycle when to register or withdraw its contributions.

It provides `ctx.dafeiyu` and has no model surface of its own. The FWK core bundle mounts it before its provider rows; providers declare `inject: ['dafeiyu']`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The organizer row takes no configuration fields:

```yaml
- id: dafeiyu
  name: '@deepseek-ai/dsh-dafeiyu'
```

A provider registers one generic contribution and receives a disposer:

```text
const off = ctx.dafeiyu.register({
  id: 'example',
  async create(runtime) {
    return {
      scope: 'all',
      tools: () => exampleTools(runtime.ctx),
      promptSections: () => [EXAMPLE_PROMPT_SECTION],
      promptVariables: () => [{ name: 'example_role', provider: () => 'helper' }],
      onAgentCreated: agent => wireExample(agent),
      onTurnEnd: input => observeTurn(input),
      dispose: () => releaseExampleResources(),
    }
  },
})
```

`register()` rejects an empty id, a duplicate id, or a missing `create` function with an error naming the contribution. `create()` runs immediately and may return a contribution, a promise, or `undefined`; `undefined` leaves the registration available but `stopped`. Calling the returned disposer removes the registration and releases its contribution, tools, prompt sections, prompt variables, and admitted hooks. A provider registers while its own plugin row is enabled and loaded and unregisters on unload or when its own configuration turns the feature off. There is no second organizer-level switch and no configuration field to flip one.

The organizer registers a host-level neutral `name` prompt variable (`an AI agent`) through an optional `systemPrompt` injection, so templates that reference `{{name}}` remain assemblable when the optional personality capability is disabled, unloaded, or reloading; the registration is removed with the organizer. A composition without `systemPrompt` still starts and passes its tests. A contribution can add a per-agent `promptVariables(agent)` entry whose variables are registered on `agent.ctx.systemPrompt` and shadow that host default while the contribution is wired.

`status()` returns one `ContributionStatus` per registered contribution in registration order: `id`, `state` (`starting`, `active`, `failed`, or `stopped`), an optional one-line `failure` summary, and an optional `lastTurnAt` timestamp. `status()` is a synchronous snapshot; it never reads disk and never re-runs `create()`. `legacyConfig()` returns the sorted dotted key names of any removed `dafeiyu.capabilities` data on the effective row configuration; only key names are returned, never the configured values.

The row schema declares no fields. A legacy profile containing `dafeiyu.capabilities.<id>.enabled` still starts: the organizer ignores the stale keys, logs one startup warning naming them, and reports them through `legacyConfig()` for the doctor diagnostic. The stale keys no longer gate anything. Remove `dafeiyu.capabilities` from the profile and enable or disable each feature through the Plugins page or the plugin's own settings page.

## Understand the implementation

`src/index.ts` exports the `Dafeiyu` service, `src/api.ts` implements it, and `src/types.ts` holds the provider, contribution, runtime, turn, status, and configuration types.

Each registration retains its provider, an `AbortController`, a ready promise, the current contribution, the state and failure summary, the last turn timestamp, the host tool disposers, and one list of agent-level disposers per wired agent. `create()` starts as soon as `register()` is called. While its promise is unsettled the record reports `starting`; resolution publishes the contribution as `active`; rejection or a wiring, tool-registration, or turn-hook failure records the one-line failure summary as `failed` without stopping other contributions. A registration is never retried automatically.

Tools are registered on the host tool registry, not on an individual agent, so a preset's `tool-face` can hide them; a preset cannot hide a tool registered on its own agent scope. Registration waits for running agents to go idle before replacing the host tool definitions, and publishes once the tool service appears when it was not yet available. A `root`-scoped contribution denies its host tools on child agents. Prompt sections are registered with `agent.ctx.systemPrompt.section` and prompt variables with `agent.ctx.systemPrompt.variable`; all disposers are retained, `onAgentCreated` runs last, and a wiring failure rolls back that agent's earlier variables and sections before marking the contribution failed without touching others.

On every `turn/end` event, including aborted and errored turns, the organizer resolves the live agent, applies the scope filter, and calls each contribution's `onTurnEnd` serially within the session; different sessions dispatch in parallel. A hook failure is contained and recorded as that contribution's failure. A provider that only handles successful turns checks `input.event.data.reason.kind` itself.

Every activation owns a generation, an abort controller, and a ready resolver. A superseded `create()` result only disposes what it created: it cannot publish over a newer activation or mark it failed. Activation also wires live agents that were not wired yet: an idle agent receives the new variables, sections, and hooks immediately, while a busy agent switches after its turn settles; an agent already carrying the registration is left for its explicit re-wire path. An `app-boot/config-reload` stops every registration synchronously and serializes retire-then-recreate per registration, awaiting asynchronous `dispose()` before creating again and re-wiring agents that were already wired; a busy agent is re-wired after its turn settles. Service unload and registration disposal abort admission, wait for admitted turn hooks, await the contribution disposer, and then revoke host tools and agent-level registrations.

There is no `remote.dafeiyu` namespace and no browser status list. Health is read by the `doctor` package through `ctx.dafeiyu.status()` and `ctx.dafeiyu.legacyConfig()`.

## Model Experience

### No model surface

#### What the model sees

Nothing direct. The organizer registers no tool, prompt section, context source, or session message; contributions appear only when a provider supplies them through `tools`, `promptSections`, or `promptVariables`, and that provider owns their text, values, and schemas. The only built-in variable is the neutral `name` fallback (`an AI agent`) interpolated into a section that references `{{name}}` without an overriding contribution.

#### Token effect

Zero direct token effect. A wired contribution adds only what its own provider declares; the organizer adds no wrapper text, schema, or message of its own.

#### KV Cache effect

No effect of its own. The provider that contributes a stable prompt section or tool schema owns the resulting prefix behavior, and the organizer never rewrites an existing contribution.

## Known Limitations and Deferred Work

- **Shared names fail the later contribution** — two contributions that register the same tool or prompt-section name are not arbitrated; the later registration fails, that contribution becomes `failed`, and the earlier one stays.
- **A root-scoped variable stays off child scopes** — a `root`-scoped contribution's `promptVariables` are not visible to child agents; they retain the host-level `name` fallback or their own scoped value.
- **Asynchronous disposal delays the next create** — `Contribution.dispose` may return a promise and the organizer awaits it before creating the replacement on reload, so a release that never settles delays it; providers should bound their own cleanup.
- **A stopped registration is still listed** — `create()` returning `undefined` or a reload that is draining a registration reports `stopped`; the provider must call its disposer to remove the record.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The organizer is deliberately feature-agnostic: feature names, configuration keys, plugin rows, and enable rules belong to the provider packages. The removed `capabilities` configuration is detected only to report stale names; no value under it is interpreted.

</details>
