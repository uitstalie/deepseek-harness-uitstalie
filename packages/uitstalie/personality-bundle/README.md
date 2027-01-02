---
description: "Dafeiyu personality self-developed built-in plugin bundle: the global personality provider, its output-style, writing-rules, and persona-card plugin page, requiring the FWK core bundle."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-personality

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-personality` is the Dafeiyu personality self-developed built-in plugin bundle. Its patch inserts the retained internal `personality` provider, `ui-personality` plugin page, and `persona-card` provider as one removable bundle, and its `dsh.bundle.requires` declaration names `@deepseek-ai/dsh-uitstalie-fwk-core` as the required framework bundle. The persona-card capability stays off by default, and it has no separate plugin page or uninstall entry. Web and Desktop profiles install and select the bundle by default after memory; Headless, ACP, and SDK profiles do not.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The bundle declares `dsh.bundle.patch`, `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`, and two `dsh.bundle.cleanup` entries for the bundle-owned `personality` and `persona` directories below the Harness home. Installing or enabling it resolves the FWK core bundle first, installs a missing core from the running installation's local artifact, reuses an already installed core without duplicating the dependency or selection, and keeps FWK core ahead of it in the profile selection. FWK core provides `dafeiyu` and `systemEnvironment`. The personality provider uses shared document functions to read and write global files through the host's `fs` service. A failed requirement installation restores `package.json` and `pnpm-lock.yaml` before any selection is saved. Disabling or removing FWK core while this bundle is enabled is refused with this bundle listed as a dependent unless the caller asks to cascade dependents first; removing personality keeps FWK core installed and selected for other bundles.

The `personality` row registers one generic `ctx.dafeiyu` contribution with the global `PERSONALITY.md` profile, the two output-style slots, writing rules, prompt sections, and the `personality_analyze` / `personality_apply` tools while its plugin row is enabled; the organizer capability gate is gone. `ui-personality` registers one `plugins.bundle.config` page keyed by this bundle's package name instead of `settings.section`, so Settings carries no self-developed output-style or writing-rules entry. The page has three tab panels, each with its own draft and save controls: output style (the ordinary and super slots through the existing version-guarded `remote.personality` namespace), writing rules (the existing list, add, edit, enable/disable, preview, and delete controls through `remote.personality`), and persona card (the volatile `enabled`, `active`, and `maxBytes` fields of the `persona-card` row through `configForms`, saved as one revision-fenced mutation with empty text clearing an override). The personality row's `name` and `outputStyleLinks` keep their existing form-free YAML configuration. Switching tabs keeps each panel's staged edits; leaving the page discards the staged output-style drafts and persona-card edits. Disabling the bundle withdraws the provider contribution, the persona-card row, and the page; enabling it again restores them. The bundle row on the Plugins page is the only main switch.

The persona-card row reads `$DSH_HOME/persona/*.md`, exposes `/persona` and `/director`, and keeps its own volatile `enabled` option at its shipped default `false`; the persona prompt section and `persona_state` tool register only when that option is enabled on this row's own settings page. The director note contribution stays enabled by default with the plugin row. Its card files are owned data of this bundle, and `/persona` remains the per-session selection surface. `personality` owns `$DSH_HOME/personality/` with `PERSONALITY.md`, `OUTPUT_STYLE.yaml`, `SUPERAGENT_OUTPUT_STYLE.yaml`, `WRITING_RULES.yaml`, and the `legacy/` backup. Uninstall keeps both directories by default; only a visible selection of `personality-data` or `persona-cards` deletes that directory. When the profile's `cordis.patch.yml` holds overrides for this bundle's own rows, the Host's uninstall plan also offers a separate `profile-overrides` item with default keep; selecting it removes only the overrides for `persona-card`, `personality`, and `ui-personality` and preserves unrelated user overrides. The profile-owned tarball copy under `plugin-packages/` is a separate optional cleanup item and also stays by default. Sessions, storages, workspace records, project documents, workspace `.dsh` data, user files, the official deployment persona preset, FWK core, and other bundles' data are never offered for deletion. Reinstall after deletion starts from a clean initial state; reinstall after keeping reuses the retained data.

The source build stages the bundle tarball and its entry in `plugin-packages/bundled-plugins.json`; a source checkout resolves the same bundle as a `link:` workspace directory, and a packaged installation installs it from a profile-owned tarball copy. Existing Web/Desktop profiles gain personality during migration after models, FWK core, token-calculator, home-backup, and memory without duplicating an existing dependency or selection.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the internal `personality` and `persona-card` packages, which own their prompt sections and the `personality_analyze`, `personality_apply`, `persona_state`, and `/persona` / `/director` surfaces. The bundle itself adds no model-visible content.

#### KV Cache effect

Prefix-stable while the underlying prompt sections and tool definitions are unchanged, exactly as the internal packages document; the plugin page only edits stored configuration and sends no provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Requires the FWK core bundle** — `dafeiyu` and `systemEnvironment` come from `@deepseek-ai/dsh-uitstalie-fwk-core`; without that selected bundle the personality rows cannot load.
- **Only the volatile persona-card fields have a form** — `active` and `maxBytes` are edited through `configForms`; the personality row's `name` and `outputStyleLinks` remain profile-YAML-only.
- **Bundle data is kept unless selected** — uninstall never deletes the personality or persona directories, profile overrides, or the tarball copy by default; only explicitly checked cleanup items remove them.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
