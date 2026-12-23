---
description: "The .dsh store settings and rules browser on the FWK core bundle page, and the Web sidebar Session-menu entry for reading a workspace's .dsh rules."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-tool-dsh-store

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-tool-dsh-store` contributes the `.dsh` section of the FWK core bundle page and adds one **Rules** entry to the Web sidebar's Session context menu for every Session that belongs to a Workspace. On the plugin page it edits the `store-atom` `ensureRoot` and `tool-dsh-store` `indexRoot` fields through the shared config forms and reads a selected workspace's rules; the sidebar entry opens that workspace's `.dsh` rules as buttons in the shared `Modal`. It rides the store's Remote namespace (`remote.dshStore`), so the list is the Host's own loaded set and neither surface writes rule files.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Where the entry appears

The plugin occupies `sidebar.workspaces.session.menu.item`, the legacy React list in the Session row's context menu. The entry renders only when the Session belongs to a Workspace: the occupant resolves that Workspace from the Workspace list, and its accessible name carries the Session's display title. A Session outside every Workspace has no entry; changing which Workspace owns the Session moves the entry with it.

The same client plugin registers a `.dsh` section into the `fwkCore.dsh` child slot owned by `ui-dafeiyu`'s `plugins.bundle.config` page for `@deepseek-ai/dsh-uitstalie-fwk-core`. The section shows the `store-atom` and `tool-dsh-store` settings rows with Save and Discard, using revision-fenced mutations from `configForms`; it also lists one workspace's rules and shows the selected rule's text. Both the section and the sidebar entry disappear when the core bundle is disabled and return when it is enabled again.

### What the entry and dialog show

The entry is a labelled menu row; selecting it dismisses the menu and lists the workspace's rule paths as buttons in the shared dialog. Selecting a path reads that rule into the same dialog through the shared code block. The list is the instruction loader's own retained set — same scan, same cross-file content deduplication — so what the dialog offers is exactly what reaches the model. A workspace with no rules, or a listing that fails, answers in the same dialog instead of an empty list.

### Data and failures

The entry reads through `remote.dshStore.listRules` and `readRule`, which the plugin mounts itself in `apply` before waiting for them in an inner scope. A Remote call resolves to a discriminated result, so a refused workspace or an unreadable rule arrives as copy in the dialog rather than as an exception. Nothing in this package writes, and the Host checks the workspace identity against its own registry.

-----

<a id="model-experience"></a>
## Model Experience

None, as the browser sidebar entry only reads rules through the store's Remote namespace; it contributes no request content and writes nothing.

#### KV Cache effect

None: the entry changes no model input.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits describe the entry's current scope.

- **Reading only** — the entry shows rules; creating, editing, and deleting them happens through the model-facing store tool.
- **No live refresh** — the list loads when the dialog opens; a rule created during the same session appears after reopening it.
- **Flat list** — rule paths are listed without grouping by their directories, which is enough while `.dsh/rules` stays shallow.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is non-authoritative working context: open questions and directions that are not decided. Shipped behavior and accepted rationale live in the sections above and in the package code.

- **Mounting route** — the package is currently mounted through the local profile patch, like the other branch-owned client plugins, rather than through the shipped Web bundle.

</details>
