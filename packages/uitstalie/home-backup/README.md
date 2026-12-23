---
description: "Scheduled snapshots of the harness home for operators who must recover sessions, storages, or profile configuration after a deleted or damaged $DSH_HOME."
kind: "package-reference"
---

# @deepseek-ai/dsh-home-backup

English | [中文](README.zh.md)

## Summary

`dsh-home-backup` copies the harness home's durable state to a directory outside `$DSH_HOME` on a fixed interval and keeps a bounded number of snapshots. One snapshot takes the configured home entries whole — `sessions` and `storages` by default — each profile's configuration files, and the credentials file only when asked. The plugin is host-only: it contributes no tools, no prompt sections, and no Session events, and it writes one `manifest.json` per snapshot so a restore can tell what a snapshot contains.

## Table of Contents

- [Use this package](#use-this-package)
- [Home inventory](#home-inventory)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### What a snapshot contains

A snapshot copies each configured home entry recursively, then the known configuration files of every `profiles/<name>` directory: `package.json`, `pnpm-workspace.yaml`, `cordis.yml`, and `cordis.patch.yml`. Profile dependencies and build output stay out, because they are reinstallable. `manifest.json` records the snapshot name, creation time, source home, copied entries with their file and byte counts, and whether credentials were included.

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `destination` | `<user home>/dsh-backups` | Directory that holds the snapshots; it must sit outside `$DSH_HOME` |
| `intervalMs` | `1800000` | Interval between snapshots (at least one minute) |
| `initialDelayMs` | `30000` | Delay before the first snapshot; `0` snapshots at mount |
| `retain` | `24` | Snapshots kept, including the newest |
| `paths` | `["sessions", "storages"]` | Home-relative entries copied whole |
| `profileConfig` | `true` | Copy each profile's configuration files |
| `credentials` | `false` | Copy `.credentials.yaml`; enable only when the destination is protected |

Each run writes its snapshot into a sibling staging directory and renames it into place, so a destination never exposes a partly written snapshot. A failed run removes its staging directory, reports the failure through the host log, and leaves the next scheduled run armed. Retention removes the oldest snapshots beyond `retain` after the new snapshot lands.

The home directory and the default destination are resolved at mount: `ctx.systemEnvironment.dshHome()` / `homeDir()` when that atom is mounted, otherwise the host-native `resolveDshHome()` / `os.homedir()`. A pinned environment atom therefore pins both paths in a test, and a bare mount keeps working without the branch layer.

This package is retained as the internal package of the `@deepseek-ai/dsh-uitstalie-home-backup` self-developed built-in plugin bundle. Web and Desktop profiles install and select that bundle by default; Headless, ACP, and SDK profiles do not. The package has no settings form, so configuration stays YAML-only on the `home-backup` row in the profile's `cordis.patch.yml`; the bundle's Plugins page is the standard bundle detail page with its switch and Remove. The bundle declares no `dsh.bundle.requires` edge: it reuses `systemEnvironment` when FWK core provides it and keeps the fallback above when the service is absent. Disabling or removing the bundle unloads the row and clears its timers; enabling or reinstalling it restores scheduled snapshots.

Uninstall cleanup keeps the backup destination by default. The bundle's `dsh.bundle.externalCleanup` declaration resolves the `destination` field on the `home-backup` row and offers verified snapshots as a separate external cleanup item; only an explicit selection deletes `snapshot-*` directories whose `manifest.json` records `format: 1`, that directory name, and this Harness home. The destination directory itself, other homes' snapshots, staging directories, unrelated files, the user home, sessions, storages, workspace records, `.dsh` data, and profile configuration are never deleted. The profile-owned tarball copy under `plugin-packages/` is the other optional cleanup item.

### Restoring

Stop every `dsh` process, then copy a snapshot's `sessions` and `storages` directories back over the new home; `manifest.json` states which home and entries the snapshot came from. Restoring a profile's configuration means copying the `profiles/<name>` files back beside the profile's dependencies, which the profile manager reinstalls.

-----

## Home inventory

Every manifest records each top-level Harness home entry with a `covered` flag: `true` when the selection copied it, `false` when the snapshot only documents that the entry existed. When the plugin mounts, it compares the newest snapshot inventory with the current home and warns with the names of entries that disappeared. A warning means data loss, not a restore opportunity: an entry marked `covered: false` was never copied and cannot be restored from that snapshot.

<a id="model-experience"></a>
## Model Experience

None, as scheduled snapshots copy sessions, storages, and profile configuration between host paths and never construct or alter a model request.

#### KV Cache effect

None: a snapshot changes no model input, so no cached prefix is affected.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Full copies, not increments** — every snapshot copies the selected trees in full, so disk use scales with snapshots × data. Retention, not delta storage, bounds it.
- **No encryption** — a snapshot is a plain file copy. Keep the destination on a protected volume and leave `credentials` off unless that holds.
- **Not a consistency point** — a file being written while it is copied, such as the active session log, is captured as read. A snapshot is recovery material, not a transaction log.
- **No manual trigger** — scheduling is the only entry point; an ad-hoc copy or restore runs through the filesystem.
- **Snapshots run only while a host process runs** — the timers belong to the serving process, so a machine that never starts `dsh` never snapshots; an OS-level scheduler is the alternative when backups must continue without it.
- **Overlapping runs are skipped** — a snapshot still in flight makes the next scheduled tick return without starting another; a later tick runs after it finishes.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is non-authoritative working context: open questions and directions that are not decided. Shipped behavior and accepted rationale live in the sections above and in the package code.

- **Incremental snapshots and a restore command are open ideas, not decisions.**
- **The destination is user configuration, not a derived path; a deployment that mounts this row on a network share owns that share's retention.**

</details>
