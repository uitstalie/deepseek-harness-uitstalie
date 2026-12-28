---
description: "Choose an Agent’s tools, prompt sections and skills through declarative presets. One process can run several compositions. Failed definitions remain visible, while existing Agents retain the composition they already use."
kind: "package-reference"
---

# @deepseek-ai/dsh-agent-preset-registry

English | [中文](README.zh.md)

## Summary

Choose an Agent’s tools, prompt sections and skills through declarative presets. One process can run several compositions. Failed definitions remain visible, while existing Agents retain the composition they already use.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Minimal configuration

```yaml
- id: agent-preset-registry
  name: '@deepseek-ai/dsh-agent-preset-registry'
  config:
    default: standard
- id: preset-standard
  name: '@deepseek-ai/dsh-agent-preset'
  config:
    id: standard
    plugins: []
```

| Field | Default | Meaning |
|---|---|---|
| `default` | none | Preset ID used when none is requested. The registry can serve recorded selections without a default. Omitting the preset then returns `agent-preset/no-default` with the available IDs |

The Web definitions come from the `dsh-web-app` bundle, and the [`sdk-preset` profile](../../bundle/sdk-preset/README.md) mounts generated copies of them. Definitions are ordinary plugin rows; the registry neither scans directories nor accepts preset paths. The `selectedDefault` volatile field of the `agent-preset-registry` entry retains the user default, which new sessions resolve over the deployment `default`; the session controller overrides that default with `commander` for a new Session in a super Workspace when the request names no preset. A profile patch may still carry the retired `modeSelectionEnabled` field; the registry declares no such field and neither reads nor rewrites it.

The registry writes no declarations. The `read` Remote renders one declaration’s child list back as entry-list YAML (`!!js` conditions included) so a client can show what a preset composes; nothing accepts YAML back. A new preset or an override of a shipped one is a bundle patch: an `insert` of a `@deepseek-ai/dsh-agent-preset` row, or a patch keyed by that row’s id, installed into the profile with `plugin_manager`; Creator mode authors such bundles in conversation.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Each declaration eagerly creates a registry-owned scope and an in-memory Loader tree. A declaration that names `extends` instead composes its base's row list and mounts it on first read, because sibling preset rows activate concurrently and the base may not be declared yet; an unknown base and a cycle are reported as failures and retried on the next read. Updating or removing a declaration retires its previous revision. Agents, children and temporary historical reads retain references; releasing the final reference disposes the retired tree. Plugin registrations inherit the preset scope, and the Agent scope’s parent link controls visibility. The Host continues to share the Agent loop.

A preset service provider and its consumers must share one `cordis:group` isolation realm. Entry-local isolation does not propagate through the Agent registration scope: ordinary Context lookup outside the group, including `agent.ctx`, still selects the Host realm. `agentPresets.serviceFor()` explicitly inspects the retained composition; it does not change ordinary service lookup.

Activation auditing checks imports, missing services and globally leaked services. Import failures, activation failures and leaks reject the mount. A row waiting for a Host service stays mounted: reads report it as pending without blocking, the Loader's `loader/settled` announcement re-audits it, and a binding waits for that one settlement before deciding, so startup order does not decide the outcome. Failure prevents new bindings to that definition. A refused definition emits `agent-preset/rejected` carrying its preset id, a failure code (`agent-preset/invalid`, `agent-preset/extends-missing`, `agent-preset/extends-cycle`, `agent-preset/row-failed`, or `agent-preset/service-leaked`), and the failing source: `composition`, a child row's identity, or a leaked service name. A definition that joins, leaves, or settles its activation emits `agent-preset/roster`, and a Loader settlement emits it again after a read reported a pending row, so a subscriber re-reads `list()` when the roster can have moved instead of re-reading on a timer; the event carries no state, so no subscriber publishes a copy that was already stale. `presetForSession(session)` synchronously reads the latest recorded preset ID, or null when none is recorded. Prompt and loop consumers share `currentPresetId(ctx, session)` from `@deepseek-ai/dsh-agent`, which prefers this live projection when the registry is mounted and uses the Session header only without it. Session logs retain the preset ID and blank-session selections; recovery after restart uses the current definition of that ID and rejects a missing definition. `select` leaves a blank Session that records the requested preset and already runs its current revision unchanged, without another selection record or `tools/change`.

A Session's preset can change while no turn is running and none has started under its recorded preset: `select` recomposes the Agent and appends `agent-preset/selected`, and otherwise refuses with `agent-preset/locked`. A Session whose log records no preset, such as one an importer or a profile without a roster wrote, stays selectable whatever turns its log holds. When its Agent enters `running` under a preset, the registry appends the selection record before that turn's `turn/start`, so the first turn it runs under a roster fixes the preset. The `agentPresetSelectable` projection carries this state to clients, and the `composed` Remote reads the preset a live Agent is composed under while its log records none. The `label` Remote reads display metadata for the preset a Session records, or null when none is recorded or the definition is unavailable.

`inspectCompositions()` reads all revisions retained by this registry; passing an Agent context selects its exact revision, or returns an empty list when it has no binding here. Each `AgentPresetInspection` contains a preset ID, detached active-module references with their resolution bases, and leaked-service names. Inspectors query the runtime service rather than a module-local mount table; the results contain no Loader trees or fibers. [composition-inventory.ts](src/composition-inventory.ts) defines these records.

A declaration's `role` is the preset-side tier vocabulary (`super`, `actor`, `reviewer`, `subagent-slim`). The roster and `resolve()` publish it, and `presetRoleOf(agent)` reads it from the Agent's composed preset. The declaration is the only authority: an Agent's own `options.role` and its durable lineage never stand in for it, so a preset that declares no `role` — such as a mode rather than a tier — publishes none and its Agents have no tier role. An unrecognized declared value rejects the declaration at activation. The shipped `commander` preset declares no role, and preset selection never restricts or hides a preset by role; a role is a code-level distinction, separate from personality files.

| File | Responsibility |
|---|---|
| [index.ts](src/index.ts) | Registration, revisions and Agent bindings |
| [mount.ts](src/mount.ts) | Scoped plugin trees and activation auditing |

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Scope](../../core/scope/README.md) — Registration isolation.
- [Agent](../../core/agent/README.md) — Session runtime.
- [Cordis](../../../docs/cordis-primer.md) — Plugin configuration and lifecycle.

<a id="model-experience"></a>
## Model Experience

### Preset selection

#### What the model sees

Nothing directly: the selected preset’s `plugins` own the model-visible tools and prompt sections.

#### Token effect

None from this package; each mounted `plugins` row declares its own tools and sections.

#### KV Cache effect

Existing Agents retain their plugins and prompts. New Agents build their prefixes from the current definition. Selecting another preset for a Session that already has turns replaces its system prompt and tool schemas, so its next request shares no cached prefix with the earlier ones.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Inheritance patches the base in the fixed order `remove`, `override`, then `add`, and a derived declaration must not carry `plugins`. `remove` deletes inherited rows by id before `override` and `add` run; it is refused for an id that no inherited row declares (the error lists the available ids), for a row the same preset adds, and for an id the same preset overrides. A base must be declared in the same deployment; its rows are not searched for by name elsewhere.
- Presets are not security sandboxes: YAML and plugins can execute Host code. A user override replaces the complete child list and does not automatically merge future changes to the builtin list. Old revision implementations are not retained across process restarts.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
