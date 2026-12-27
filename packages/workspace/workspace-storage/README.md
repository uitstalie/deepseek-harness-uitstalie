---
description: "The built-in workspace storage component: the workspace-route backend, dual-write mirror, migration helpers, and active-work removal guard carried by dsh-base."
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-storage

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-workspace-storage` is the built-in component that owns the workspace storage route, the dual-write mirror, and the active-work removal guard. `dsh-base` mounts it as `workspace-storage`; it injects only `storage` and imports no removable workspace bundle. The external `workspace-tools` package consumes its storage helpers and migration functions from the `@deepseek-ai/dsh-workspace-storage/api` subpath; the Loader entry exports only the plugin, while the existing workspace data paths, Session ownership, and storage semantics remain unchanged.

## Table of Contents

- [Use this package](#use-this-package)
- [Storage and removal guard](#storage-and-removal-guard)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The base bundle mounts the component once:

```yaml
- id: workspace-storage-route
  name: '@deepseek-ai/dsh-workspace-storage'
```

`DSH_WORKSPACE_STORAGE` selects `legacy`, `dual`, or `unified`; an absent or empty value selects `legacy`, and an unrecognized value fails at load with `WORKSPACE_STORAGE_MODE_INVALID`. The component registers the `workspace-route` backend every mode. In `dual` and `unified` it also waits for `storageDomain` and mounts the mirror that projects each committed registry state into the two indexes under `workspace/`. The legacy `@deepseek-ai/dsh-workspace-tools/startup` entry re-exports this component so old profile rows keep working.

## Storage and removal guard

The route keeps the existing paths: `legacy` and `dual` forward to `storages/workspace.json`; `unified` serves `storages-v3/workspace.json`, seeds it once from the legacy location when absent, and never overwrites an existing unified document. The unit at the legacy location remains the readable rollback copy. Reads accept both the frozen v2 unit and the current v3 unit, resolving a v3 workspace's directory through its default environment. The mirror refuses a projection that disagrees with the current unit with `WORKSPACE_STORAGE_DIVERGED`. Migration helpers provide dry-run planning, per-file record copying, digest validation, rollback drills, and status checks over the same layout.

When a plugin manager is present, the component registers the removal guard for `@deepseek-ai/dsh-uitstalie-workspace`. The guard blocks removal while a Session in a registered workspace is running or while a dispatch task under the active records root is `pending`, `in_progress`, `waiting_review`, or `blocked`. Terminal tasks (`done`, `cancelled`) do not block. An unreadable or unrecognized task record is reported as a blocker rather than treated as inactive. The guard never deletes data and remains active when the removable workspace bundle is disabled or removed, because the storage component is part of the installed DSH code.

<a id="model-experience"></a>
## Model Experience

None, as the component registers storage infrastructure and a removal check and contributes no tool, prompt section, or model-visible text.

#### KV Cache effect

None. It adds no prompt or tool schema.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Whole-unit seeding only** — the unified route seeds whole-unit workspace documents; a per-record unit is refused with `WORKSPACE_STORAGE_ROUTE_UNSUPPORTED`.
- **Active-task scan is local and synchronous** — the removal guard reads durable task records from the active records root and running Sessions from the live registries of the same process; it does not probe other machines or processes.
- **Shared data is never cleanup** — removing the external workspace plugin leaves these records, Sessions, storages, project documents, and workspace `.dsh` files in place; only the profile-owned tarball copy and profile overrides targeting that bundle's own rows are optional cleanup items.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
