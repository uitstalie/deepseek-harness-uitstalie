---
description: "FWK workspace self-developed built-in plugin bundle: workspace sessions, dispatch tasks, intent cards, messages, artifacts, project records, and the super-agent read_inputs advisor, requiring FWK core."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-workspace

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-workspace` is the FWK workspace self-developed built-in plugin bundle. Its patch inserts the retained internal `workspace-tools` package once and declares `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`. The toolset keeps tasks, dispatch, messages, intent cards, artifacts, records, and the super-agent `read_inputs` tool and permissions. Web and Desktop profiles install and select the bundle by default; Headless, ACP, and SDK profiles do not.

## Table of Contents

- [Use this package](#use-this-package)
- [Storage and removal](#storage-and-removal)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The bundle is a profile dependency on Web and Desktop. Installing or enabling it resolves the FWK core requirement first, from the bundled local tarball or the existing profile dependency, and selects core before workspace. A failed closure install restores `package.json` and `pnpm-lock.yaml` and saves no selection. The previous `workspace-tools` row and direct dependency came out of `web-app` and now live only in this bundle's patch and bundled tarball. The internal package still owns the tools, prompts, read_inputs, and the `ctx.workspaceTasks`, `ctx.workspaceDispatchRelations`, and `ctx.workspaceDecisions` services.

The workspace toolset has only YAML row configuration and no UI data channel. Its Plugins page is the standard bundle detail with the enable switch and Remove; it registers no `plugins.bundle.config` page and no `settings.section`. Disabling removes the `workspace-tools` row, its tools, prompt sections, and provider services; enabling restores them. The capability provider map resolves legacy `workspace` and `workspace-tools` section ids to this bundle's page.

<a id="storage-and-removal"></a>
## Storage and removal

The workspace storage route, mirror, migration helpers, and active-work guard live in the built-in `@deepseek-ai/dsh-workspace-storage` package referenced by `dsh-base`; `workspace-tools` consumes that package instead of owning the route. Removing the workspace bundle therefore keeps existing workspace data and storage access intact. The bundle declares no cleanup paths: workspace records, Sessions, storage, project documents, workspace `.dsh` rules and skills, user files, and other bundles' data are always preserved. The Host lists only the bundle's own profile patch overrides and its profile-owned tarball copy as optional cleanup items, kept by default.

When a workspace Session is running or a dispatch task is active, the built-in guard blocks removal and lists the active work in the Host plan and the Plugins confirmation; the confirmation cannot be submitted until that work ends. With no active work, removal keeps all shared data and can be followed by a catalog reinstall that reuses it. When only the profile-owned tarball is selected for cleanup, that copy is deleted while all workspace data remains.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the internal `workspace-tools` package, which owns the workspace tool schemas, prompt sections, and rendered results. That package README documents the complete model-visible tool surface and write-lease behavior.

#### KV Cache effect

The bundle adds nothing itself; while the `workspace-tools` row is enabled, its fixed tool schemas and prompt sections are contributed at the positions documented by that package.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **YAML-only configuration** — workspace and super-agent settings have no form data channel, so they remain on the `workspace-tools` YAML row; no form page is invented.
- **Removal waits for active work** — a running workspace Session or an active dispatch task blocks removal; ending or cancelling that work is required before the cleanup plan can remove the bundle.
- **Shared data is not cleanup** — workspace records, Sessions, storage, project documents, workspace `.dsh` data, and user files are never offered for deletion.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
