---
description: "Use lock-free task, message, artifact, overview, and session-dispatch tools with durable workspace records."
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-taskmanager

English | [中文](README.zh.md)

## Summary

Create and update dispatch tasks, record receipts, share artifacts, and coordinate workspace Sessions. Durable messages support final, progress, and urgent control channels; filesystem writes stay lock-free and may race.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount this plugin after the FWK core services that provide the organizer, tools, Session store, workspace registry, filesystem, and durable store.

### When to choose it

Choose this plugin when agents need task lifecycle, state cards, artifact references, inter-session messages, completion notices, overview, or `workspace_sessions` dispatch. Choose `workspace-file` for read-only project files and `read_inputs`; keep `workspace-tools` for callers of `workspace_records`.

### Minimal configuration

The plugin mounts as a Cordis row; the workspace bundle includes it. Configuration fields are optional; see the generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-workspace-taskmanager).

```yaml
- id: workspace-taskmanager
  name: '@deepseek-ai/dsh-workspace-taskmanager'
```

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Task records, state cards, message records, decision links, and artifact references stay under the durable workspace-record root. A send writes its queued inbox record before calling SessionController. A stable message id lets SessionController check the live inbox and Session log before accepting a retry.

The `workspace-taskmanager` row registers tools and the `workspace-directory` and `workspace-routing` prompt sections through `dafeiyu`. The legacy `workspace-tools` row detects the task service and keeps only `workspace_records` and `ask_user_question_plus`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Read-only workspace-file views](../workspace-file/README.md)
- [Legacy workspace project-record tools](../workspace-tools/README.md)
- [Workspace bundle composition](../workspace-bundle/README.md)
- [Generated workspace tool schemas](../../../docs/tool-catalog.md#deepseek-aidsh-workspace-taskmanager)

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the workspace-taskmanager contribution, which owns the task, message, artifact, overview, state-card, and dispatch tool schemas.

#### KV Cache effect

The package contributes tool definitions and two prompt sections when its plugin row is enabled; tool results append after the existing reusable request prefix. The workspace-directory pointer varies only with the registered-workspace count.

## Known Limitations and Deferred Work

- `workspace_sessions.delete` refuses unless the host SessionController exposes a delete method.
- Concurrent filesystem changes may race; this plugin does not serialize checkout writes.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The default bundle mounts taskmanager before the `workspace_records` facade. The package has no dependency on `workspace-file` or the legacy workspace bundle.

</details>
