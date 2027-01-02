---
description: "Dafeiyu memory self-developed built-in plugin bundle: the global memory capability provider and its memory settings plugin page, requiring the FWK core bundle."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-memory

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-memory` is the Dafeiyu memory self-developed built-in plugin bundle. Its patch inserts the retained internal `memory` provider and `ui-memory` settings page as one removable bundle, and its `dsh.bundle.requires` declaration names `@deepseek-ai/dsh-uitstalie-fwk-core` as the required framework bundle. The internal provider owns the global memory store at `$DSH_HOME/memory/GLOBAL.md`, its archive, the `memory_write`/`memory_forget`/`memory_search` tools, the `memory` system prompt section, and the `/memory` command. Web and Desktop profiles install and select the bundle by default after the existing default bundles; Headless, ACP, and SDK profiles do not.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The bundle declares `dsh.bundle.patch`, `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`, and one `dsh.bundle.cleanup` entry for the bundle-owned `memory` directory below the Harness home. Installing or enabling it resolves the FWK core bundle first, installs a missing core from the running installation's local artifact, reuses an already installed core without duplicating the dependency or selection, and keeps FWK core ahead of it in the profile selection. A failed requirement installation restores `package.json` and `pnpm-lock.yaml` before any selection is saved. Disabling or removing FWK core while this bundle is enabled is refused with this bundle listed as a dependent unless the caller asks to cascade dependents first; removing memory keeps FWK core installed and selected for other bundles.

The `memory` row registers one generic `ctx.dafeiyu` contribution with id `memory` while its plugin row is enabled; the organizer capability gate is gone. The `ui-memory` page registers `plugins.bundle.config` under this bundle's package name instead of `settings.section`, so Settings carries no self-developed memory section. The form edits the `memory` row's volatile fields (the detail, brief, and forget turn ages, sessions kept in `MEMORY.md`, body budget, and the summary provider and model) through `configForms` and saves them as one revision-fenced mutation; discarded edits are dropped on leave, and the remaining fields stay profile-YAML-only. Disabling the bundle withdraws the provider contribution, its tools, the `/memory` command, and its form page, and enabling it again restores all of them; the bundle row on the Plugins page is the only main switch.

The only plugin-owned cleanup item below `$DSH_HOME` is the `memory` directory holding `GLOBAL.md`, `GLOBAL.archive.md`, and migration records. Uninstall keeps it by default; only a visible selected cleanup item deletes it. Sessions, storages, workspace records, project documents, workspace `.dsh` data, user files, other bundles' data, and the profile-owned tarball copy under `plugin-packages/` are not part of that directory; the tarball copy is offered separately and also kept by default. Removing memory with cleanup leaves a clean initial state for reinstall; keeping it reuses the existing store.

The source build stages the bundle tarball and its entry in `plugin-packages/bundled-plugins.json`; a source checkout resolves the same bundle as a `link:` workspace directory, and a packaged installation installs it from a profile-owned tarball copy. Existing Web/Desktop profiles gain memory during migration after the models, FWK core, token-calculator, and home-backup bundles without duplicating an existing dependency or selection.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the internal `memory` package, which owns the fixed `memory` system prompt section and the `memory_write`, `memory_forget`, and `memory_search` tool schemas and results.

#### KV Cache effect

Prefix-stable while the fixed prompt section and tool definitions are unchanged, exactly as the internal `memory` package documents; tool results append after the reusable prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Requires the FWK core bundle** — `@deepseek-ai/dsh-uitstalie-fwk-core` supplies `dafeiyu` and `systemEnvironment`. The `memory` row also requires the host filesystem service `fs`.
- **Only seven fields have a form** — the page edits the volatile `memory` row fields through `configForms`; retention, cleanup, and summary-frequency fields remain profile-YAML-only.
- **Memory data is kept unless selected** — uninstall never deletes the global store, archive, or migration records by default; only the explicitly checked `memory-data` cleanup item removes the bundle-owned directory.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
