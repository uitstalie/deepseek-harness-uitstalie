---
description: "Workspace storage routing and dual-write mirroring."
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-storage

English | [中文](README.zh.md)

## Summary

`dsh-base` loads `@deepseek-ai/dsh-workspace-storage` for workspace storage routing and dual-write mirroring.

## Table of Contents

- [Use this package](#use-this-package)
- [Storage routing](#storage-routing)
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

`DSH_WORKSPACE_STORAGE` selects `legacy`, `dual`, or `unified`; an absent or empty value selects `legacy`, and an unrecognized value fails at load with `WORKSPACE_STORAGE_MODE_INVALID`. The component registers the `workspace-route` backend every mode. In `dual` and `unified` it also waits for `storageDomain` and mounts the mirror that projects each committed registry state into the two indexes under `workspace/`.

## Storage routing

The route keeps the existing paths: `legacy` and `dual` forward to `storages/workspace.json`; `unified` serves `storages-v3/workspace.json`, seeds it once from the legacy location when absent, and never overwrites an existing unified document. The unit at the legacy location remains the readable rollback copy. Reads accept both the frozen v2 unit and the current v3 unit, resolving a v3 workspace's directory through its default environment. The mirror refuses a projection that disagrees with the current unit with `WORKSPACE_STORAGE_DIVERGED`. Migration helpers provide dry-run planning, per-file record copying, digest validation, rollback drills, and status checks over the same layout.

<a id="model-experience"></a>
## Model Experience

None, as the component registers storage infrastructure and contributes no tool, prompt section, or model-visible text.

#### KV Cache effect

None. It adds no prompt or tool schema.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Whole-unit seeding only** — the unified route seeds whole-unit workspace documents; a per-record unit is refused with `WORKSPACE_STORAGE_ROUTE_UNSUPPORTED`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
