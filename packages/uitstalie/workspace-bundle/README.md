---
description: "FWK workspace self-developed built-in plugin bundle: workspace sessions, dispatch tasks, messages, artifacts, project records, and the super-agent read_inputs advisor, requiring FWK core."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-workspace

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-workspace` is the FWK workspace self-developed built-in plugin bundle. Its patch mounts the independent lock-free `workspace-taskmanager` and keeps `workspace-tools` as the compatibility owner of `workspace_records`. The bundle requires `@deepseek-ai/dsh-uitstalie-fwk-core`. `workspace-file` separately owns `read_inputs` and read-only `.dsh/projects` views. Web and Desktop profiles install and select the bundle by default; Headless, ACP, and SDK profiles do not.

## Table of Contents

- [Use this package](#use-this-package)
- [Storage and removal](#storage-and-removal)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The bundle is a profile dependency on Web and Desktop. Installing or enabling it resolves the FWK core requirement first, from the bundled local tarball or the existing profile dependency, and selects core before workspace. A failed closure install restores `package.json` and `pnpm-lock.yaml` and saves no selection. The bundle patch mounts `workspace-taskmanager` followed by the legacy `workspace-tools` compatibility row with `facadeOnly: true`. Taskmanager owns task, message, artifact, overview, judgment, state-card, and session tools; the old row supplies `workspace_records` and `ask_user_question_plus` but never restores task tools when taskmanager is disabled. `workspace-file` supplies `read_inputs`.

The workspace toolset has only YAML row configuration and no UI data channel. Its Plugins page is the standard bundle detail with the enable switch and Remove; it registers no `plugins.bundle.config` page and no `settings.section`. Disabling the bundle removes both rows and their contributions; enabling restores them. `workspace-file` remains a separately mounted FWK core plugin. The capability provider map resolves legacy `workspace` and `workspace-tools` section ids to this bundle's page.

<a id="storage-and-removal"></a>
## Storage and removal

The workspace storage route, mirror, migration helpers, and active-work guard live in the built-in `@deepseek-ai/dsh-workspace-storage` package referenced by `dsh-base`; `workspace-tools` consumes that package instead of owning the route. Removing the workspace bundle therefore keeps existing workspace data and storage access intact. The bundle declares no cleanup paths: workspace records, Sessions, storage, project documents, workspace `.dsh` rules and skills, user files, and other bundles' data are always preserved. The Host lists only the bundle's own profile patch overrides and its profile-owned tarball copy as optional cleanup items, kept by default.

When a workspace Session is running or a dispatch task is active, the built-in guard blocks removal and lists the active work in the Host plan and the Plugins confirmation; the confirmation cannot be submitted until that work ends. With no active work, removal keeps all shared data and can be followed by a catalog reinstall that reuses it. When only the profile-owned tarball is selected for cleanup, that copy is deleted while all workspace data remains.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the workspace-taskmanager contribution, which owns task, message, artifact, overview, judgment, state-card, and session tool schemas.

#### KV Cache effect

The bundle adds no schemas itself; its taskmanager row and compatibility row contribute independently owned tools and prompt sections.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **YAML-only configuration** — workspace and super-agent settings have no form data channel, so they remain on the YAML rows; no form page is invented.
- **Removal waits for active work** — a running workspace Session or an active dispatch task blocks removal; ending or cancelling that work is required before the cleanup plan can remove the bundle.
- **Shared data is not cleanup** — workspace records, Sessions, storage, project documents, workspace `.dsh` data, and user files are never offered for deletion.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
