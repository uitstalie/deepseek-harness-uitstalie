---
description: "FWK home backup self-developed built-in plugin bundle: scheduled snapshots of sessions, storages, and profile configuration copied outside the harness home, requiring FWK core."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-home-backup

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-home-backup` is the FWK home backup self-developed built-in plugin bundle. Its patch inserts the retained internal `home-backup` package as one removable bundle, and its manifest declares `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`: the internal package uses `ctx.get('systemEnvironment')` when that service is mounted and keeps its host-native fallback when it is absent. Web and Desktop profiles install and select the bundle by default after its required FWK core and the existing default bundles; Headless, ACP, and SDK profiles do not. The internal package copies the configured harness home entries and each profile's configuration files to a destination outside `$DSH_HOME` on a fixed interval and keeps a bounded number of snapshots.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The bundle declares `dsh.bundle.patch` and `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`. Its internal package is the only bundled dependency. When FWK core is enabled, `home-backup` reads `ctx.systemEnvironment` for the harness home, user home, and default destination; when that service is absent, it keeps the host-native `resolveDshHome()` and `os.homedir()` fallback. The plugin manager refuses disabling or removing an enabled FWK core without the dependent list or an explicit cascade, and disabling or removing this bundle keeps every other bundle unchanged.

The bundle has no settings form and registers no `plugins.bundle.config` or `settings.section` page. Configuration remains YAML-only on the `home-backup` row of the profile's `cordis.patch.yml`; the internal package README documents `destination`, `intervalMs`, `initialDelayMs`, `retain`, `paths`, `profileConfig`, and `credentials`. The bundle's Plugins page is the standard detail page with its switch and Remove. Disabling the bundle unloads the row, stops its timers, and hides its scheduled capability; enabling it again mounts the row and resumes snapshots.

The bundle declares no plugin-owned cleanup paths below `$DSH_HOME`. Its only plugin-owned data is the snapshots written to the configured backup destination outside `$DSH_HOME`; `dsh.bundle.externalCleanup` names the `home-backup` row's `destination` field, the `dsh-backups` default below the user home, and the `snapshot-` entries with a matching `manifest.json`. The Host resolves the destination from the profile's effective configuration and offers it as a separate external cleanup item in the uninstall confirmation, unchecked by default. Only an explicit selection deletes the verified `snapshot-*` directories whose manifest records `format: 1`, the same directory name, and this Harness home; the destination directory itself, other homes' snapshots, staging directories, unrelated files, the user home, sessions, storages, workspace records, `.dsh` data, and profile configuration remain untouched. No UI or caller confirmation means the snapshots are kept. The profile-owned tarball copy under `plugin-packages/` is the other optional cleanup item; removing the bundle itself keeps the copy until selected.

The source build stages the bundle tarball and its entry in `plugin-packages/bundled-plugins.json`; a source checkout resolves the same bundle as a `link:` workspace directory, and a packaged installation installs it from a profile-owned tarball copy. Existing Web/Desktop profiles gain home-backup during migration with its required FWK core ordered first, without duplicating an existing dependency or selection. Reinstalling from the catalog restores the row and schedule while retained snapshots and configuration stay available.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the `home-backup` package: the composed package registers the `home_backup` tool for snapshots, listing, verification, restore plans, and restore execution, and its README owns the model-visible definition and results.

#### KV Cache effect

None: mounting the bundle or scheduling snapshots changes no model input; the composed `home_backup` tool definition is fixed by the package.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No settings form or dedicated configuration page** — every configuration field stays YAML-only on the `home-backup` row; the Plugins page is the standard detail page.
- **Requires FWK core** — the bundle declares the `dsh.bundle.requires` edge; its internal package still reuses `systemEnvironment` when provided and keeps the host-native fallback when that service is absent.
- **External backups stay opt-in for deletion** — uninstall keeps the configured backup destination by default and only removes verified snapshots of this Harness home when selected separately.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
