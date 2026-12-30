---
description: "FWK core self-developed built-in plugin bundle: the generic contribution organizer, the single refresh tool, the .dsh store, the read-only host doctor command, and the plugin page."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-fwk-core

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-fwk-core` is the merged FWK core built-in plugin bundle. Its patch inserts seven internal plugin rows (`dafeiyu`, `doctor`, `refresh`, `store-atom`, `system-environment`, `ui-dafeiyu`) as one removable bundle; the `refresh` package owns the sole FWK model tool and its owner registry. It has no self-developed `dsh.bundle.requires` edge. Web and Desktop profiles install and select it by default; Headless, ACP, and SDK do not. Its plugin page is an empty configuration shell without a child slot.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

The bundle declares `dsh.bundle.patch` and no `dsh.bundle.cleanup` entries. The `.dsh/workspace`, project records, workspace records, sessions, and user project files are shared user data, not bundle-owned cleanup paths; removal never offers them for deletion, and the only optional cleanup item is the profile-owned tarball copy.

`dafeiyu` is a generic contribution organizer with no feature gate or configuration. Each feature's main switch is its own plugin row on the Plugins page or its own plugin settings; providers register and withdraw generic contributions (prompt sections, prompt variables, tools, agent or turn hooks, disposers, and scope) according to their own configuration and lifecycle. The organizer owns the host-level neutral `name` prompt variable (`an AI agent`) and the per-agent `promptVariables` interface point, so every other self-developed bundle can depend on FWK core for prompt-provider wiring without touching core packages.

`refresh` registers the single FWK workspace tool `refresh`: it reconciles the `AGENTS.md` guide region, `.dsh/workspace/index.md`, and owner-contributed generated files with the workspace as it is now. The guide and index owners register through the same owner contract available to other subplugins. The tool takes no parameters, derives its workspace from the calling Agent's registered workspace, and reports created, updated, unchanged, removed, and blocked items with paths and source summaries. Disabling or unloading this row withdraws the tool and its owner registry.

`doctor` registers only the read-only `/doctor` host command over the shared diagnostic core; it is not a model tool and carries no rules. `store-atom` provides the guarded `.dsh` store read and write interface. `ui-dafeiyu` contributes the empty FWK core page shell and the Plugins-page catalog sections.

**fwk-core storage writes are conditional by default; unconditional overwrite is not a supported path.** `store-atom` creates with `createIfAbsent`, replaces only against the observed `expected` version with `replaceIfVersion`, and deletes files only against the observed version; project record paths are validated before persistence.

A legacy `dafeiyu.capabilities` configuration in a profile is ignored rather than applied: the organizer logs the stale key names once at startup and exposes them to the doctor report as `legacy-capability-config`. Remove the stale key from the profile; enabling or disabling a feature uses the Plugins page or the owning plugin's settings.

The source build stages the bundle tarball and its entry in `plugin-packages/bundled-plugins.json`; a source checkout resolves the same bundle as a `link:` workspace directory, and a packaged installation installs it from a profile-owned tarball copy. Existing Web/Desktop profiles gain only the core bundle during migration when they already record the models bundle.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the internal organizer contributions and the `refresh` tool: providers such as memory, personality, and workspace supply prompt sections and tools owned by their packages, while `refresh` contributes its single parameterless schema and owner-composed description. The bundle itself adds no request content.

#### KV Cache effect

None from the bundle itself: it composes existing internal packages and changes no request content beyond the registered tool declarations.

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
