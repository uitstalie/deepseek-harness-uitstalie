---
description: "Source-build tarball artifacts for self-developed built-in plugin bundles: descriptor validation, local install targets, default Web/Desktop profile installation, and bundle-owned cleanup paths."
kind: "package-reference"
---

# @deepseek-ai/dsh-bundled-plugins

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-bundled-plugins` reads the self-developed built-in plugin tarball set that the DSH source build stages in `plugin-packages/`. It validates the `name`, `version`, `file`, `bytes`, and `integrity` descriptor, resolves the local `file:` tarball or source-checkout `link:` target used by the Plugins catalog, installs the Web and Desktop default bundle as a profile dependency, upgrades the profile copy with the running DSH version, and validates bundle-declared cleanup paths below the Harness home. The tarballs stay outside the DSH dependency closure and runtime `node_modules` package set; the plugin manager, app-boot, and Desktop packaging read this package for that shared mechanism.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

`readBundledPluginArtifacts(installAnchor)` returns the tarball artifacts a packaged DSH installation carries, or workspace link targets for a source checkout. `bundledPluginTarget(installAnchor, name)` verifies the tarball bytes and integrity and returns the local install spec. `ensureDefaultBundledPlugins({ profileName, profileDir, installAnchor })` installs the Web/Desktop default bundle on first use, records it in `.dsh-bundled-plugins.json`, upgrades an installed dependency to the running DSH version, and leaves an explicit user removal untouched. Repeat loads within one Node process reuse a verified tarball materialization only after rechecking the source tarball, the profile tarball copy, and the hash of the extracted package tree; an unchanged tree skips copying and extraction, while a missing, altered, or different-version copy or tree is rebuilt from the verified source. On a cold process or a different profile, the verified tarball is extracted to staging and its tree digest is compared with the existing installed tree: an identical tree is reused in place without renaming or replacing it, while a missing or differing tree is swapped in through a backup. Renames of generated files and copies retry transient Windows busy or permission failures with bounded backoff; a persistent failure is rethrown unchanged. A selected bundle without its dependency fails with a `BundledPluginError`.

`parseBundleCleanupEntries`, `resolveCleanupPaths`, and `measureCleanupPath` implement the bounded cleanup metadata shared with the plugin-manager uninstall plan. Paths are relative to the Harness home; absolute paths, `..` segments, and paths outside the home are rejected. `parseBundleExternalCleanupEntries` validates `dsh.bundle.externalCleanup` declarations for configuration-named directories outside the Harness home; the plugin manager resolves the declared row field, refuses destinations inside the Harness home or above the user home, and offers only verified plugin entries for separate opt-in deletion. `pathKey`, `canonicalizeSnapshotPath`, `isUnsafeSnapshotDestination`, `inspectSnapshotDirectory`, `scanSnapshotCandidates`, `scanOwnedSnapshots`, and `isOwnedSnapshotDirectory` are the shared snapshot safety and ownership atoms the plugin-manager cleanup and home-backup retention both use; path and scan failures throw `SnapshotPathError`.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Packaged installations are recognized by the `node_modules/@deepseek-ai/dsh` layout. The descriptor is read from `plugin-packages/bundled-plugins.json` beside the runtime or inside the DSH package. A source checkout is recognized by the real `apps/cli/package.json` anchor and the `@deepseek-ai/dsh-root` workspace manifest; default bundles resolve to `link:<workspace package directory>` there. Tarball materialization extracts a verified tarball under `profile/node_modules/<name>` and copies the tarball into `profile/plugin-packages/`; the profile manifest records a `file:` dependency. Archive inspection reads tarball bytes through the runtime Node fs, including Electron's ASAR virtual paths, parses gzip and tar headers in process to read `package/package.json`, and validates every entry path, link target, and package name/version before extraction; external `tar` only receives the verified real copy under `profile/plugin-packages/`. The verification record is process-local and bound to the artifact name, version, file, bytes, integrity, and source path; a new process or profile performs the cold copy and extraction. It reuses an installed tree only when its digest equals the freshly extracted tree; otherwise it moves the old tree to a backup, retries the replacement on transient Windows rename failures, and restores the backup if replacement still fails. Generated-tree cleanup also retries transient handle failures; a lingering backup after a successful replacement is reported as a warning rather than aborting startup. The profile marker version never authorizes skipping materialization.

</details>

-----

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Eight default bundles today** — the Web and Desktop default lists start with FWK core, then models, token-calculator, home-backup, memory, personality, writing-lint, and workspace; the seven non-core bundles declare `dsh.bundle.requires` on FWK core, and other self-developed bundles join the same list as they are split out.
- **Defaults order by their declared requirements** — the default installer reads `dsh.bundle.requires` from the offered artifacts, installs required defaults first, reuses an existing requirement without duplicating it, and fails explicitly when a new default requires an artifact the installation does not offer. Catalog installs, enable, disable, removal, and rollback of a failed requirement closure belong to the plugin manager, which resolves the same edges.
- **Cross-process verification receipts are not persisted** — repeat loads in one Node process reuse a verified tree after rechecking the source tarball, the profile tarball copy, and the extracted tree digest. A new process or profile still verifies and extracts every default tarball to staging, but reuses an existing installed tree that matches the extracted tree digest without swapping directories. No verification result is trusted from a persisted receipt alone.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
