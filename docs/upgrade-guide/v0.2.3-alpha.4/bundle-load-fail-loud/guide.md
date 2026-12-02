---
kind: upgrade-guide
description: "A listed bundle that cannot be resolved, read, or applied now fails boot instead of being skipped from the composition."
---

# A broken bundle fails boot instead of being skipped

English | [中文](guide.zh.md)

## Change

`loadProfileDirectory()` used to wrap bundle resolution, manifest reading, the platform preflight, and patch parsing in one `try`, recording every failure as a `skippedBundles` entry. A profile whose listed bundle could not be resolved, read, or applied started with that bundle's rows silently missing from the composition, and nothing was printed.

Only admission policy still skips: an unsupported Host platform and a bundle whose own DSH requirement the profile does not exempt keep their `skippedBundles` record and the saved selection. Every other failure now throws from [`loadProfileDirectory()`](../../../../packages/boot/app-boot/src/profile.ts) with the bundle named — a package that cannot be resolved, a manifest that cannot be read or parsed, a bundle that declares no `dsh.bundle`, or a declared patch file that cannot be read or parsed. `readProfileManifest()` also names the manifest path on a parse error instead of leaking a bare `JSON.parse` message.

Affected: profiles under `$DSH_HOME/profiles/<profile>/` that list a bundle missing from the installation, whose `package.json` is corrupt, or whose `dsh.bundle.patch` entry does not resolve or parse; tooling that reads `skippedBundles`.

## Migration

1. Start `dsh` after upgrading. If boot now fails, the message names the profile manifest or the bundle and the failing file.
2. Repair the named bundle: reinstall it when it cannot be resolved, fix the JSON/YAML syntax when the manifest or patch cannot be parsed, and restore the `dsh.bundle` declaration when it is missing.
3. If the bundle is intentionally not part of this installation, remove it from the profile's `bundles` list in `$DSH_HOME/profiles/<profile>/package.json` instead of keeping a layer that cannot load.
4. Confirm `dsh` starts and that `skippedBundles` lists only platform- or requirement-gated bundles.
