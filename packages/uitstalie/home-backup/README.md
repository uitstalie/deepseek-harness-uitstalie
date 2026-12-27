---
description: "Scheduled and on-demand verified snapshots of the harness home, with safe destinations, owned retention cleanup, and planned offline restoration of sessions, storages, or profile configuration."
kind: "package-reference"
---

# @deepseek-ai/dsh-home-backup

English | [中文](README.zh.md)

## Summary

`dsh-home-backup` copies durable state from the harness home to a directory outside `$DSH_HOME` on a schedule or on demand, keeping a bounded set of snapshots. New format-2 snapshots record selected entries, profile configuration, optional credentials, and per-file size, `SHA-256`, role, and directory integrity metadata. Every write validates the destination; retention and uninstall cleanup share one ownership judgment. A `home_backup` agent tool and package-root atoms cover immediate snapshots, listing, verification, restore planning, and offline restore execution.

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

A snapshot copies each configured home entry recursively, then the known configuration files of every `profiles/<name>` directory: `package.json`, `pnpm-workspace.yaml`, `cordis.yml`, and `cordis.patch.yml`. Profile dependencies and build output stay out, because they are reinstallable. `manifest.json` records the snapshot name, creation time, source home, copied entries with their file and byte counts, whether credentials were included, the top-level home inventory, and integrity metadata: every regular file with its byte length, lowercase `SHA-256`, and role (`entry`, `profile-config`, or `credentials`), plus every directory. Manifest and integrity metadata are written last, before the staging directory is renamed into place. Selected source trees containing a symbolic link, junction, or special file are refused explicitly instead of copying a link that could escape the snapshot or restore target.

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `destination` | `<user home>/dsh-backups` | Directory that holds the snapshots; it must sit outside `$DSH_HOME` |
| `intervalMs` | `1800000` | Interval between snapshots (at least one minute) |
| `initialDelayMs` | `30000` | Delay before the first snapshot; `0` snapshots at mount |
| `retain` | `24` | Owned snapshots kept, including the newest |
| `paths` | `["sessions", "storages"]` | Home-relative entries copied whole |
| `profileConfig` | `true` | Copy each profile's configuration files |
| `credentials` | `false` | Copy `.credentials.yaml`; enable only when the destination is protected |

The destination is enforced at mount and inside every public atom. It must be an absolute path without `..`, segments, or NUL; its resolved spelling and its canonical spelling through the nearest existing ancestor's `realpath` must neither equal, lie inside, nor contain the Harness home. Symbolic links, Windows junctions, drive or separator, and case aliases that resolve into the home are rejected before any directory is created, file copied, directory renamed, or entry deleted. A legal sibling directory outside the home, including one reached through a directory link whose canonical target stays outside, and the default destination remain usable. A mount with an unsafe destination fails loudly before timers or leases are created.

Each run writes its snapshot into a uniquely named sibling staging directory and renames it into place, so a destination never exposes a partly written snapshot. Scheduled and manual runs share one destination queue inside the process: concurrent runs serialize, a failed run removes only its own staging directory, and a run whose clock maps to an existing snapshot name fails with `HOME_BACKUP_SNAPSHOT_EXISTS` without replacing the existing snapshot. Manual `backupNow` runs queue behind an in-flight scheduled or manual run; a scheduled tick that arrives while a run is in flight is skipped rather than overlapping it. Retention runs after the new snapshot lands and removes only the oldest excess snapshots that the shared ownership judgment assigns to this plugin and this Harness home as real, non-link `snapshot-*` directories with a regular, parseable manifest whose format is 1 or 2, whose name matches the directory, and whose recorded home canonicalizes to the current home. Foreign-home snapshots, corrupt or missing manifests, same-name directories without a valid manifest, staging directories, unrelated files, and symbolic-link or junction directories are never deleted and are never counted as keepable owned snapshots. A format-1 snapshot is owned for cleanup and retention but is content-unverified: listing reports `legacy-unverified`, verification reports `unverified-legacy`, and restore refuses it.

The home directory and the default destination are resolved at mount: `ctx.systemEnvironment.dshHome()` / `homeDir()` when that atom is mounted, otherwise the host-native `resolveDshHome()` / `os.homedir()`. A pinned environment atom therefore pins both paths in a test, and a bare mount keeps working without the branch layer.

This package is retained as the internal package of the `@deepseek-ai/dsh-uitstalie-home-backup` self-developed built-in plugin bundle. Web and Desktop profiles install and select that bundle by default; Headless, ACP, and SDK profiles do not. The package has no settings form, so configuration stays YAML-only on the `home-backup` row in the profile's `cordis.patch.yml`; the bundle's Plugins page is the standard bundle detail page with its switch and Remove. The bundle declares `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`: it reuses `systemEnvironment` when FWK core provides it and keeps the fallback above when the service is absent. Disabling or removing the bundle unloads the row and clears its timers; enabling or reinstalling it restores scheduled snapshots.

Uninstall cleanup keeps the backup destination by default. The bundle's `dsh.bundle.externalCleanup` declaration resolves the `destination` field on the `home-backup` row and offers verified snapshots as a separate external cleanup item; only an explicit selection deletes entries confirmed by the same shared ownership scan used by retention pruning. The scan accepts real `snapshot-*` directories whose regular `manifest.json` records `format` 1 or 2, that directory name, and a home canonicalizing to this Harness home; format-1 snapshots remain removable and format-2 snapshots created by this version qualify. The destination directory itself, other homes' snapshots, corrupt manifests, staging directories, unrelated files, symbolic-link or junction directories, the user home, sessions, storages, workspace records, `.dsh` data, and profile configuration are never deleted. The profile-owned tarball copy under `plugin-packages/` is the other optional cleanup item.

### Tool and code entry points

The plugin registers one model-facing tool, `home_backup`, whenever the host has a `tools` registry. Its actions are `snapshot` (immediate backup with the configured selection and retention), `list`, `verify`, `restore_plan`, and `restore_execute`. The tool uses the mounted plugin's resolved home, destination, selection, and retention for snapshots; listing, verification, and restore run against the same home and destination. `restore_plan` is read-only and returns exact operations, directories to create, conflicts, and a `planDigest`; `restore_execute` requires that reviewed `planDigest` and the same snapshot and selection, re-verifies both snapshot and target, and refuses to restore the home occupied by this running harness, with an error pointing to the offline entry. Results are JSON text containing names, statuses, paths, counts, hashes, and digests; they never contain file bytes or credential content.

Every operation is also a stable `@deepseek-ai/dsh-home-backup/operations` subpath export that other shells can call without the tool registry: `snapshot`, `backupNow`, `runBackup`, `listSnapshots`, `verifySnapshot`, `planRestore`, `executeRestore`, `executeRestoreWithDigest`, `executeOfflineRestore`, `pruneSnapshots`, `scanOwnedSnapshots`, `inspectSnapshotDirectory`, `isOwnedSnapshotDirectory`, `assertSafeBackupDestination`, `isUnsafeBackupDestination`, `canonicalizeBackupPath`, `probeHomeUsage`, and the `HomeBackupError` class with its stable codes. The lower-level atoms stay separately callable: `runBackup`, `snapshot`, and `backupNow` create one snapshot; `pruneSnapshots` runs retention alone; `listSnapshots` and `verifySnapshot` are read-only; `planRestore` is read-only; `executeRestore` executes a returned plan; `executeRestoreWithDigest` and `executeOfflineRestore` recompute the plan from a request and execute only when its digest matches. Shared ownership types and manifest, integrity, and plan types are exported from the same root; the destination-safety and snapshot-ownership atoms live in [`@deepseek-ai/dsh-bundled-plugins`](../../util/bundled-plugins/README.md) and are re-exported here so the native host cleanup and retention cannot drift apart.

<a id="restoring"></a>
### Restore planning and execution

`planRestore` first performs full verification: ownership, manifest fields, entry counts, per-file size and `SHA-256`, directory membership, extra files or directories, links, and path traversal or drive aliases in integrity records. It then plans only the selected entries and snapshotted profile configuration, with credentials included only when the snapshot actually contains a credentials file and `credentials: true` is passed explicitly. It never restores `manifest.json` and never deletes or schedules deletion of target data that is not selected. The plan is deterministic and read-only: it lists every `overwrite` or `add` operation with the snapshot hash and the existing target hash for overwrites, every directory it will create, and every conflict (symlink or junction at a target or parent, a directory where a file is required, a file where a directory is required). The `planDigest` binds the request, verified snapshot digest, target state hashes, operations, directories, and conflicts.

`executeRestore` re-verifies the snapshot and target state, refuses a stale plan when either changed, refuses any plan with conflicts, and acquires the exclusive offline lock under `<home>/state/home-backup` before touching the target. Every home-backup plugin instance holds a live lease there while mounted; restore refuses with `HOME_BACKUP_HOME_ACTIVE` whenever a live instance lease, a live offline lock, or an unreadable lease is present, including the running harness's own home. Overwriting starts only after the existing target files are copied to a rollback directory and their hashes match the plan; each replacement re-checks the target's current hash, stages the snapshot file in a unique sibling temporary file, verifies the copy, and renames it conditionally. Additions are published with an atomic no-replace hard link, so a new object that appeared after planning is never overwritten. A failure during copying, replacement, or cancellation restores overwritten originals from the rollback copies, removes files and directories this run added, removes its temporary files, and reports the original failure with a completed rollback. If rollback cannot be confirmed, `HOME_BACKUP_ROLLBACK_FAILED` reports the retained rollback directory, the restored paths, the failed paths, and the original cause for manual recovery instead of reporting success. Successful runs remove the rollback directory; a cleanup failure after a successful apply is reported separately with the retained directory.

The target home recorded in the snapshot manifest must be the home being restored; a foreign-home snapshot is refused. For a stopped home, use the offline entry from a separate Node process after every `dsh` process using that home has stopped:

```js
// Run with plain Node after stopping every dsh process that uses `home`.
import { planRestore, executeOfflineRestore } from './packages/uitstalie/home-backup/lib/types/operations.js'
const request = { home, destination, snapshot, paths: ['sessions', 'storages'], profileConfig: true, credentials: false }
const plan = await planRestore(request)
if (plan.conflicts.length > 0) throw new Error('resolve restore conflicts before executing')
const result = await executeOfflineRestore(request, plan.planDigest)
console.log(JSON.stringify(result))
```

Both functions are exported from the `operations` subpath; the offline entry is a library atom rather than a new executable or package bin, because supported Node applications launch only through `dsh` profiles. `credentials: true` restores the credentials file only when the snapshot contains it and writes its content only to the target file; plans, results, errors, and logs never include the credential text, though the manifest does record its size and hash.

-----

## Home inventory

Every manifest records each top-level Harness home entry with a `covered` flag: `true` when the selection copied it, `false` when the snapshot only documents that the entry existed. When the plugin mounts, it compares the newest snapshot inventory with the current home and warns with the names of entries that disappeared. A warning means data loss, not a restore opportunity: an entry marked `covered: false` was never copied and cannot be restored from that snapshot.

<a id="model-experience"></a>
## Model Experience

### The `home_backup` tool

#### What the model sees

When the host has a tool registry, the plugin registers one `home_backup` tool whose actions are `snapshot`, `list`, `verify`, `restore_plan`, and `restore_execute`. Its description explains the configured backup destination, the explicit snapshot statuses, the read-only `planDigest` review step, refusal to restore a live home, and the offline entry; results are JSON text reporting names, statuses, paths, counts, hashes, digests, and failures without file contents. The plugin adds no prompt section or Session event.

#### Token effect

A fixed tool definition is present in the tool catalog for the session; its description and parameter set do not vary with snapshots, home size, or session history. Tool results grow with the number of listed entries or restore operations.

#### KV Cache effect

Prefix-stable: the `home_backup` tool definition and its description are constants, so mounting or scheduling snapshots changes no model input and tool results append after the cached prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Full copies, not increments** — every snapshot copies the selected trees in full, so disk use scales with snapshots × data. Retention, not delta storage, bounds it.
- **No encryption** — a snapshot is a plain file copy. Keep the destination on a protected volume and leave `credentials` off unless that holds; including credentials records their hashes in the snapshot manifest.
- **Not a consistency point** — a file being written while it is copied, such as the active session log, is captured as read. A snapshot is recovery material, not a transaction log.
- **Format compatibility** — new snapshots are format 2 with integrity metadata. Format-1 snapshots remain readable for inventory, listing, ownership-based retention, and uninstall cleanup, but verification marks them `unverified-legacy` and restore refuses them. Older code that only recognizes format 1 does not verify or clean format-2 snapshots.
- **Links and special files are refused** — a selected source tree containing a symbolic link or junction fails the snapshot explicitly; snapshots restore only real directories and regular files.
- **Restore is for the recorded home** — the manifest's recorded home must canonicalize to the target home; a snapshot from another home is listed as `foreign-home` and cannot be restored by these atoms.
- **Occupancy proof is plugin-scoped** — restore refuses while any home-backup instance lease or offline lock is live or unreadable, which covers every mounted home-backup plugin including this running harness. Harness profiles that do not mount home-backup hold no such lease; stop every `dsh` process using the target home before the offline entry. A generic Harness-wide home lock is owned by core, not this package.
- **Offline entry is a library function** — `executeOfflineRestore` runs from a separate Node process after the home is stopped; the plugin adds no package bin or standalone application to respect the `dsh` application-launch rule.
- **Snapshots run only while a host process runs** — the timers belong to the serving process, so a machine that never starts `dsh` never snapshots; an OS-level scheduler is the alternative when backups must continue without it.
- **Scheduled overlap is skipped; manual runs queue** — a scheduled tick during an in-flight run returns without starting another, while manual immediate backups queue behind in-flight work through the same destination queue; same-clock naming conflicts fail explicitly.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is non-authoritative working context: open questions and directions that are not decided. Shipped behavior and accepted rationale live in the sections above and in the package code.

- **Incremental snapshots remain an open idea, not a decision.**
- **The destination is user configuration, not a derived path; a deployment that mounts this row on a network share owns that share's retention.**

</details>
