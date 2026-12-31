---
description: "FWK core self-developed built-in plugin bundle: the generic contribution organizer, read-only doctor diagnostic, .dsh store, rules tools, rules sidebar entry, and store configuration."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-fwk-core

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-fwk-core` is the merged FWK core built-in plugin bundle. Its patch inserts nine internal plugin rows (`dafeiyu`, `doctor`, `refresh`, `ui-dafeiyu`, `system-environment`, `store-atom`, `tool-dsh-store`, `ui-tool-dsh-store`, `agent-instructions-plus`) as one removable bundle; the bundled `refresh-core` package remains for memory's `refresh_global` and the FWK `refresh` tool does not depend on it. It has no self-developed `dsh.bundle.requires` edge. Web and Desktop profiles install and select it by default; Headless, ACP, and SDK do not. Its plugin page is only a `.dsh` store settings and rules browser shell.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The bundle declares `dsh.bundle.patch` and no `dsh.bundle.cleanup` entries. The `.dsh` rules, skills, projects, workspace records, sessions, and user project files are shared user data, not bundle-owned cleanup paths; removal never offers them for deletion, and the only optional cleanup item is the profile-owned tarball copy.

`dafeiyu` is a generic contribution organizer with no feature gate or configuration. Each feature's main switch is its own plugin row on the Plugins page or its own plugin settings; providers register and withdraw generic contributions (prompt sections, prompt variables, tools, agent or turn hooks, disposers, and scope) according to their own configuration and lifecycle. The organizer owns the host-level neutral `name` prompt variable (`an AI agent`) and the per-agent `promptVariables` interface point, so every other self-developed bundle can depend on FWK core for prompt-provider wiring without touching core packages. `doctor` registers the read-only `doctor` tool and `/doctor` command over one shared diagnostic core; both entries follow the bundle's enablement and are withdrawn and restored with it. The former capabilities page registers `plugins.bundle.config` under `@deepseek-ai/dsh-uitstalie-fwk-core` and renders only a `fwkCore.dsh` child slot; `ui-tool-dsh-store` contributes the `.dsh` store settings (`store-atom.ensureRoot`, `tool-dsh-store.indexRoot`) and a read-only workspace rules browser through that slot without a runtime import between feature plugins. No `uitstalie-dsh` bundle, page, or dependency edge remains.

`refresh` registers the FWK-owned `refresh` tool as a read-only validation shell with `list`, `help`, and validation-item routing, plus the built-in `project_overview` item that checks `AGENTS.md` and `.dsh/workspace/index.md` with P1-P9 lint and link-target existence probes; it returns only `status` and `message`, never generates or modifies documents, and neither reads nor writes `.dsh/state.json`. The tool, item registration service, and registrations follow the bundle row's load/unload lifecycle. `doctor` remains unchanged, read-only, and never calls refresh. There is no UI, slash command, RPC, or confirmation card for refresh, and no automatic cleanup hook.

**fwk-core storage writes are conditional by default; unconditional overwrite is not a supported path.** `store-atom` creates with `createIfAbsent`, replaces only against the observed `expected` version with `replaceIfVersion`, and deletes files only against the observed version; rules and skills authoring goes through validated, duplicate-refusing domain atoms, and generic file tools or raw `ctx.fs` mutations cannot bypass that boundary. `workspace_index` fails explicitly when a mounted `workspaceRegistry` throws or the model cannot be fully scanned before any generated file or marker is written.

A legacy `dafeiyu.capabilities` configuration in a profile is ignored rather than applied: the organizer logs the stale key names once at startup and exposes them to the doctor report as `legacy-capability-config`. Remove the stale key from the profile; enabling or disabling a feature uses the Plugins page or the owning plugin's settings.

The source build stages the bundle tarball and its entry in `plugin-packages/bundled-plugins.json`; a source checkout resolves the same bundle as a `link:` workspace directory, and a packaged installation installs it from a profile-owned tarball copy. Existing Web/Desktop profiles gain only the core bundle during migration when they already record the models bundle.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the internal organizer contributions and `.dsh` store tools: the registered providers supply prompt sections and tools owned by their packages, and the `doctor` tool contributes its read-only health report schema for agent and super callers. The bundle itself adds no request content.

#### KV Cache effect

None from the bundle itself: it composes existing internal packages and changes no request content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Every other self-developed bundle depends on this one** — models, token-calculator, home-backup, memory, personality, writing-lint, and workspace declare their `dsh.bundle.requires` edge to this bundle, and the Web/Desktop default bundle list starts with FWK core.
- **Workspace storage split is not part of this bundle** — the built-in workspace storage route and mirror remain inside the installation.
- **Legacy configuration is reported, not deleted** — the doctor diagnostic names stale `dafeiyu.capabilities` keys without changing the profile file.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
