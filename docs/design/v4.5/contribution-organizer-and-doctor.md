# Contribution organizer and read-only doctor diagnostic

English | [中文](contribution-organizer-and-doctor.zh.md)

Status: implemented; included in the currently installed Windows build | 2026-12-24; status synced 2026-12-26 | Source: user direction for v4.5. Implemented in source and `origin/cli-desktop`; the decisions recorded here are frozen with no open design question. The 2026-12-26 architecture decision makes FWK core the bottom plugin providing prompt interface points: `dafeiyu` owns the host-level neutral `name` fallback and the per-agent `promptVariables` interface point, and all other self-developed bundles depend on FWK core.

> Target-design status (2026-12-31): this page records the earlier implemented FWK core contributions and doctor design and remains current-implementation history until replacement code lands. For FWK's target design see [FWK refresh tool design](fwk-refresh-design.md); that document supersedes this page where it describes FWK's target tools, ownership, rule delivery, or required mechanics. `doctor` remains a host read-only diagnostic, not an FWK model tool.

## User decisions

- Remove the FWK core capability list instead of repairing the "wait for capability gate value" behavior.
- `fwk/dafeiyu` provides only a generic contribution interface: prompt sections, tools, agent and turn hooks, disposal, scope, and related generic capabilities. It owns no feature switch, no per-feature configuration, and no concrete feature rule.
- FWK core is the bottom plugin providing prompt interface points; every other self-developed bundle declares `dsh.bundle.requires` on it, `dafeiyu` owns the host-level neutral `name` fallback and the per-agent `promptVariables` interface point, and personality contributes its configured `name` through that point instead of registering a global variable directly.
- Every feature's main switch belongs to its own plugin: the Plugins page plugin row or that plugin's own configuration and page.
- The diagnostic has two entries: an agent-callable `doctor` tool and a user-typed `/doctor` command, both over one read-only diagnostic core.
- Audit report P1 item 1 (host capability-switch atomic that waits for runtime state) is withdrawn and superseded by this decision.

## Architecture

### Generic contribution organizer

`@deepseek-ai/dsh-dafeiyu` exposes `ctx.dafeiyu` with two methods. `register({ id, create })` validates a non-empty unique id and a `create` function, starts `create(runtime)` immediately, and returns a disposer. `create` returns a generic contribution or `undefined`. A contribution carries any of `scope: 'root' | 'all'`, `tools()`, `promptSections(agent)`, `promptVariables(agent)`, `onAgentCreated(agent)`, `onTurnEnd(input)`, and `dispose()`. The organizer wires prompt sections, prompt variables, and agent hooks per agent, registers tools once on the host tool registry so preset `tool-face` rules still apply, denies root-scoped tools on child agents, dispatches completed turns serially within one session, isolates failures, keeps superseded activation generations from publishing, wires live agents when a contribution activates (idle agents immediately, busy agents after their turn settles), serializes reloads (`app-boot/config-reload`), awaits asynchronous disposal before recreating, and revokes everything on unload. Through an optional `systemPrompt` injection the organizer registers the host-level neutral `name` prompt variable (`an AI agent`) and removes it with the organizer, so preset templates referencing `{{name}}` assemble even when the optional personality capability is disabled, unloaded, or reloading; a composition without `systemPrompt` still starts. A contribution's `promptVariables(agent)` entries register on `agent.ctx.systemPrompt` and shadow that fallback while wired. `status()` is a synchronous read-only snapshot of each registration's `id`, `state` (`starting`, `active`, `failed`, `stopped`), optional one-line failure summary, and optional last turn timestamp.

The organizer has no `capabilities.<id>.enabled` field, no `enabledByDefault`, no contract version, no label or description metadata, no settings section link, no enable-gate API, no `loader/volatile-update` gate reconciliation, and no `remote.dafeiyu` status namespace. It knows no feature name or feature rule. The row schema declares no fields.

### Per-plugin switches

Each provider registers its generic contribution while its own plugin row is enabled and loaded, and unregisters when that row is unloaded or its own configuration turns the feature off. The Plugins page plugin switch is the only main enable entry; there is no second organizer-level switch or intermediate state.

| Provider | Contribution id(s) | Behavior |
|---|---|---|
| `memory` | `memory` | Registers the fixed prompt section and three memory tools while the row is enabled; `/memory` is registered on the same row lifecycle. |
| `personality` | `personality` | Registers the personality prompt sections, contributes the `name` prompt variable through `promptVariables`, and registers `personality_analyze` / `personality_apply` while the row is enabled; disabling, unloading, or reloading leaves the organizer's neutral `name` fallback and re-enabling restores the configured or default name on live agents. |
| `persona-card` | `persona`, `director` | The row's own volatile `enabled` option defaults `false` and only enables the `persona` prompt section and `persona_state` tool when set true on the row's own settings page; `director` keeps its shipped default-on behavior; `/persona` and `/director` follow the plugin row lifecycle. |
| `token-calculator` | `tokens` | Registers `count_tokens` while the row is enabled; `/tokens` follows the same lifecycle. |
| `tool-dsh-store` | `store.rules`, `store.skills`, `store.index` | Registers `manage_rules`, `manage_skills`, and `workspace_index` while the row is enabled; the read-only rules Remote stays separate. |
| `workspace-tools` | `workspace-tools` | Registers its tools and workspace prompt sections while the row is enabled. |
| `doctor` | `doctor` | Mounted by FWK core; registers the `doctor` tool and `/doctor` command while the row is enabled. |

Feature commands stay owned by their plugin and start and stop with the same plugin row as their tools and prompt sections.

### FWK core page

`ui-dafeiyu` contributes only the `plugins.bundle.config` page shell for `@deepseek-ai/dsh-uitstalie-fwk-core` and declares the `fwkCore.dsh` child slot. The page renders no capability list, status list, toggle, organizer form, or provider settings link. `ui-tool-dsh-store` still contributes the `.dsh` settings (`store-atom.ensureRoot`, `tool-dsh-store.indexRoot`) and the read-only workspace rules browser through that slot, so the `.dsh` settings and rules browsing remain available.

### Read-only doctor

`@deepseek-ai/dsh-doctor` is assembled by the FWK core bundle as its `doctor` row. Its core `collectDoctorReport(ctx)` reads `ctx.dafeiyu.status()`, `ctx.dafeiyu.legacyConfig()`, and, when composed, `ctx.pluginManager.listBundles({ names })` and `ctx.pluginManager.listPlugins()`. It returns one stable-structured report: `healthy`, `bundles`, `contributions`, and `issues`. Bundles are sorted by name, contributions by id, and issues by severity rank, code, subject, and message. Bundle facts report installation, selection, live enablement, availability, and management error; contribution facts report state and failure summary; issues cover failed, starting, or stopped contributions, disabled or missing bundles, bundle dependency blocks, missing or failed rows, plugin-manager availability, and stale legacy configuration. The report never includes configured values or credentials.

The `doctor` tool is a generic `ctx.dafeiyu` contribution registered with `minRole: 'agent'`, so the existing host tool face, preset `tool-face`, and role rules apply unchanged. `/doctor` is a command registered on the same plugin row. Both call `collectDoctorReport(ctx)`; the tool returns the structured report and renders the same text `/doctor` returns. `/doctor` reports `Doctor: healthy — no issues found.` when nothing is wrong and lists every health item and failure reason otherwise. The core performs no configuration write, no repair, no contribution rebuild, and does not depend on any inspected feature being enabled. Disabling FWK core withdraws the doctor tool and command with the bundle; enabling it restores both.

## Legacy configuration strategy

The `dafeiyu` row schema declares no supported fields. An existing profile may still carry `dafeiyu.capabilities.<id>.enabled`. Startup does not fail: the organizer ignores the stale keys instead of interpreting or applying them, logs one startup warning naming the stale keys, and exposes their sorted key names through `ctx.dafeiyu.legacyConfig()`. The doctor report lists each as a `legacy-capability-config` warning with its `dafeiyu.capabilities.<id>` subject. Values under those keys are never read as switches, validated as switches, or returned. The diagnostic never edits or deletes the profile configuration. The user removes `dafeiyu.capabilities` from the profile and enables or disables each feature through its plugin row or its own settings page. Generated config catalogs list only the empty `dafeiyu` row schema and the new per-plugin fields such as `persona-card.enabled`.

## Superseded audit recommendations

The historical evidence in [the plugin atomic-action audit](plugin-atomic-action-audit.md) stays intact. The following recommendations are withdrawn or superseded and are not work items:

- P1 item 1 (organizer capability-switch atomic that waits for runtime state) is withdrawn; the capability list and generic gate are deleted rather than repaired.
- Cross-package item 2's mention of `ui-dafeiyu`/`dafeiyu` switch waiting and cross-package item 4's mention of organizer gate `settle` are superseded for the removed gate.
- Any later recommendation that changes a capability gate value, a capability list entry, or an `enabledByDefault`/`capabilities.<id>.enabled` switch no longer applies; features are enabled and disabled only through their own plugin rows or own configuration.
- All P1 audit items are fixed or withdrawn; the retained P2/P3 recommendations are only suggestions awaiting user review and selection, and are not approved or implemented. This decision does not reopen the withdrawn capability-gate items.
