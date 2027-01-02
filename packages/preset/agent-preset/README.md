---
description: "Define an Agent’s child plugins in ordinary Cordis YAML. Declare several presets and let sessions select one. Definitions load eagerly, and edits affect subsequently created Agents."
kind: "package-reference"
---

# @deepseek-ai/dsh-agent-preset

English | [中文](README.zh.md)

## Summary

Define an Agent’s child plugins in ordinary Cordis YAML. Declare several presets and let sessions select one. Definitions load eagerly, and edits affect subsequently created Agents.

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
| `id` | required | Stable preset identifier |
| `plugins` | required unless `extends` | Child plugin entry list |
| `extends` | unset | Preset whose child plugin list this one composes |
| `remove` | unset | Inherited row ids deleted before `override` and `add` |
| `override` | unset | `{ id, config }` replacements for inherited rows, by row id |
| `add` | unset | Rows appended after the base's rows, in declaration order |
| `name` | unset | Display name |
| `description` | unset | Display description |
| `copy` | unset | Locale dictionary keys for the display copy, `{ name, description }`; a preset that declares them is displayed through the locale dictionaries and grouped as built-in |
| `role` | unset | Tier role: `super`, `actor`, `reviewer`, or `subagent-slim`; the registry resolves an Agent's role from this declaration |
| `order` | unset | Roster order |
| `availability` | unset | Show the preset by default. `legacy` requires the Legacy mode switch in Settings. `hidden` omits it from the picker. Both remain available by ID. |

The declaration row’s `id` addresses Loader edits; `config.id` is the preset identity saved by sessions. Child entry IDs may be omitted and assigned by Loader.

A preset that declares `extends: <preset-id>` composes the base’s child list and declares no `plugins` of its own; declaring both is refused. Each derived layer patches the rows its base produced in a fixed order: `remove` deletes inherited rows by id, each `override` entry replaces one inherited row’s `config` by id while keeping its position, then `add` appends rows in declaration order. The base resolves through any number of levels when the derived preset is first read, so a base declared later in the same composition still applies. An unknown base reports `agent-preset/extends-missing`; a chain returning to a preset it already named reports `agent-preset/extends-cycle` with the chain. `remove`, `add`, or `override` without `extends`, a `remove` or `override` id that no inherited row declares, a `remove` naming a row the same preset adds, a `remove` and `override` on the same id, and an appended row id that already exists are rejected as `agent-preset/invalid`; an unknown `remove` id reports the inherited ids it could have named.

The package also exports `@deepseek-ai/dsh-agent-preset/tool-face`, a child plugin that restricts a preset's model-visible tools to one declared `allow` list. Mount it last in `plugins` and name the tools to keep; the allow list is the complete face, so a tool the preset's own rows register is hidden too when unlisted — the preset's rows register on the preset scope, and its Agents see them as inherited tools. The `ALWAYS_VISIBLE` list (`writing_lint`, `refresh`, `workspace_message_send`, `workspace_message_edit`, `workspace_message_retract`) is appended when `feature.alwaysVisibleTools` is enabled and omitted when it is disabled; the feature never rewrites a preset's `allow` list. Every tool on the declared face is activated in the preset scope, so a projection whose definition requests `deferLoading` loads immediately on that face; an explicit `tool-defer` entry still defers it. `run_code` is a registry root and is left alone. An allowed name that `OPTIONAL_TOOL_BUNDLES` attributes to an optional bundle and that resolves to no tool once the preset's rows settle logs a warning naming the tool and the bundle to enable; the face omits it rather than refusing the preset. A name no optional bundle owns stays a deployment choice: a missing web provider or capability tool keeps the face smaller instead of refusing the preset. Only the allow list is required: the always-visible baseline degrades the same way on a deployment that does not ship those rows.

`@deepseek-ai/dsh-agent-preset/tool-defer` is its sibling for context cost: mount it with the `defer` list of low-frequency tool names, and the preset's schema projection marks them `deferLoading` for the provider without changing visibility, permission, or dispatch. Deferral is additive along the scope chain; a name nothing offers is accepted so the preset can defer a tool another deployment's host face supplies.

The package also ships the `skills/` directory that Agent Mode and Legacy mode mount through `skill-filesystem`. It holds one skill, `dsh-doc`: a short `SKILL.md` that sets the order for finding DSH facts (runtime inspection when its tools are available, then the installed documentation and package sources) and states that loading the skill authorizes no file or profile change, plus `references/` read on demand and copyable `templates/` bundles. The references cover locating documentation, plugin development, bundle display metadata and detail documents, Web UI plugins, MCP bundles, extension practices, user actions, verification and user experience review, icon and feature-image drawing, agent presets, the Loader patch dialect, tool design, upgrades across DSH releases, and `references/packages.md`, which `scripts/gen-plugin-packages.ts` generates and `doc-sync` checks for freshness. The rendered `SKILL.md` and every reference except `packages.md`, read with line numbers, stay under the 8192-character threshold above which the tool-result pruner in both modes trims results.

Edit tool design rules in [skills/dsh-doc/references/tool-design.md](skills/dsh-doc/references/tool-design.md). The repository skill `.agents/skills/agent-experience/SKILL.md` only links to that file.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[index.ts](src/index.ts) registers a definition and returns its disposer to Cordis. The plugin’s group marker preserves child `!!js` expressions until their own plugins load. The [registry](../agent-preset-registry/README.md) owns revision retention and release.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Scope](../../core/scope/README.md) — Registration isolation.
- [Agent](../../core/agent/README.md) — Session runtime.
- [Cordis](../../../docs/cordis-primer.md) — Plugin configuration and lifecycle.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the declared plugins, which own model-visible tools and prompts.

#### KV Cache effect

A live Agent’s composition stays stable; new Agents can use an updated definition.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Requires the `agentPresets` service. Duplicate preset IDs fail declaration loading. Declarations provide no directory, file-copy or file-delete operations.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
