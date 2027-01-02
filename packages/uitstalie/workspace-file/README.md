---
description: "Read registered workspaces and project records and check the project index without writing files."
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-file

English | [中文](README.zh.md)

## Summary

Inspect workspace members and project records without rewriting them. Use `refresh` with `item: "project_index"` to check the index, structure files and guidance markers.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

FWK Core mounts this plugin after `refresh` and the store. A missing refresh service fails registration. `project_index` accepts no parameters and reports `ok` or `needs_changes` with diagnostics.

<a id="understand-the-implementation"></a>
## Understand the implementation

`ctx.workspaceFile` provides `overview`, `layout`, `read` and `check`. Project reads validate terms and projections. The index check uses the global store and the current project. Unloading removes the validation item.

<a id="model-experience"></a>
## Model Experience

### `read_inputs`

#### What the model sees

Only the super agent sees `read_inputs`. It reports missing and invalid evidence. No writing tools or reminders are registered.

#### Token effect

One tool schema and requested results.

#### KV Cache effect

The tool set stays stable while mounted.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No repair.** Agents edit documents separately. Set `provideReadInputs: false` on a co-mounted `workspace-tools` row to avoid duplicate advisors.

<a id="dev-note"></a>
### Dev Note

None.
