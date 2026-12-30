---
description: "FWK refresh agent tool: reconcile the AGENTS.md guide region, the workspace index, and owner-contributed generated files with the workspace as it is now."
kind: "package-reference"
---

# @deepseek-ai/dsh-refresh

English | [中文](README.zh.md)

## Summary

`dsh-refresh` provides the single parameterless FWK model tool `refresh` and the owner registry it composes its prompt from. It resolves the calling Agent's registered workspace, asks each mounted owner for its owned files' desired content, validates ownership and workspace containment, compares deterministically with disk, and commits changed generated files through per-workspace serialized atomic writes. Built-in guide and index owners update the `AGENTS.md` guide region and render `.dsh/workspace/index.md` from Markdown documents under `.dsh/workspace/docs/`. Removed generated content is archived under `.dsh/workspace/archive/` before deletion; author documents and `.dsh/memory` are never targets.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

FWK core inserts the `refresh` row; disabling or unloading that row withdraws the tool, the owner registry service, and the built-in owners. The plugin injects `ctx.tools` and `ctx.fs`; it reads the workspace registry per call and reports a clear error when the calling Session belongs to no registered workspace.

The tool needs no configuration. The guide and index owners are registered in `apply()` through the same `registerOwner()` path external subplugins use. An owner registers its owned workspace-relative paths or patterns, its short model-visible writing prompt, and a `reconcile` callback. Registration refuses an empty id, an empty owned-file list, a duplicate id, and overlapping path claims. The disposer removes the contribution without touching files it created; an existing file with no mounted owner is left alone.

Each refresh call reports per item the owner, workspace-relative path, outcome (`created`, `updated`, `unchanged`, `removed`, or `blocked`), source summary, blocked reason when relevant, and the archive path when generated content was removed. A callback failure blocks only that owner's items and leaves its existing files unchanged; other owners still report independently.

<a id="understand-the-implementation"></a>

## Understand the implementation

- `src/api.ts` registers the tool, the `ctx.fwkRefresh` owner registry, and the built-in owners. The model-visible description is composed from the fixed core instruction plus each mounted owner's id, owned files, and prompt, so importing another owner changes the prompt without a second tool.
- `src/workspace.ts` resolves the registered workspace from the calling Session and builds the read-only view. It rejects absolute paths, parent segments, symbolic-link components, and resolved targets outside the workspace root.
- `src/guide.ts` renders the brief guide under the `<!-- fwk:guide:begin -->` / `<!-- fwk:guide:end -->` markers, preserves every byte outside the region, and blocks on legacy managed markers or an incomplete marker pair with the path and reason.
- `src/index-owner.ts` scans Markdown files under `.dsh/workspace/docs/`, derives each title and first-paragraph description, groups them under headings, and links each document without copying its rules. An empty document area is stated plainly.
- `src/engine.ts` serializes calls on one workspace, validates ownership and containment, creates missing directories, compares desired and current bytes, writes with `createIfAbsent` or `replaceIfVersion` through the filesystem service, and archives removed generated files before deleting them. Ordinary Markdown carries no version field, digest header, or companion state file.
- `src/paths.ts` normalizes workspace paths and matches or intersects owner path patterns, including `*`, `?`, and `**` segments.

<a id="model-experience"></a>

## Model Experience

### The `refresh` tool

#### What the model sees

The model sees one parameterless `refresh` tool. Its description starts with the fixed core instruction and appends one line per mounted owner with the owner id, owned paths, and its writing rule and source. A call returns a short header summarizing outcomes and one line per item: owner, path, outcome, source summary, any blocked reason, and any archive path. The tool never accepts a raw path, another workspace, or replacement text.

#### Token effect

The declaration adds one small fixed schema per agent at or above the `agent` role. The description grows only with the number of mounted owners; each built-in owner contributes one concise prompt line. Results list one line per managed file and never dump document contents.

#### KV Cache effect

The tool schema is stable between owner registration changes and contributes to the tool prefix. Owner mount and unload change the composed description, so a model turn after that change sees a new prefix. Refresh results are ordinary tool results appended after the reusable prompt prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The guide owner derives the brief guide from the workspace root's top-level directories and fixed guidance; workspace-specific wording must be written by the author outside the managed guide region.
- The index owner indexes only Markdown documents under `.dsh/workspace/docs/`; other file kinds and author links are not rewritten.
- Generated-content archival keeps files under `.dsh/workspace/archive/`; it is not a general archive service, and no pruning policy is provided.
- Per-workspace serialization is process-local. Two processes refreshing the same workspace rely on the filesystem version guard to report a stale conflict instead of interleaving silently.
- The design's separate real-workspace trial remains a later approved step.

<a id="dev-note"></a>

### Dev Note

The tests mount the real plugin, local filesystem, workspace registry, and agent loop over isolated temporary workspaces. Run `pnpm exec vitest run packages/uitstalie/refresh/tests`.
