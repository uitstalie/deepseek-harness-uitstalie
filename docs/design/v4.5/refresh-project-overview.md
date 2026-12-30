# refresh project_overview subcommand

English | [中文](refresh-project-overview.zh.md)

Status: design draft for the FWK `refresh project_overview` subcommand; awaiting review; no implementation | Recorded 2026-12-31 | Source: the user directed that the FWK design be split by subcommand and that maintenance of `AGENTS.md` and `.dsh/workspace/index.md` be designed first as `refresh project_overview`; the user further directed that formatting rules that can be checked mechanically be enforced by a lint script that blocks writes, that content and organization rules keep the earlier design, and that per-subcommand `sha256` values live in a separate `.dsh/state.json`. This document designs only this subcommand; [Tool-first FWK redesign](fwk-tool-first.md) owns the master command shell and [refresh state.json](refresh-state-json.md) owns the state file. It changes no code, configuration, package README, or workspace data.

## Scope

`project_overview` is FWK's built-in sub-maintenance item registered with the single `refresh` tool. It maintains two workspace documents: `AGENTS.md` at the workspace root, and `.dsh/workspace/index.md` (the workspace index). It is one item among the items `refresh` lists; it is not a separate model tool, not a `/` host command, and registers no tool of its own.

The item owns its parameters, writing rules, validation logic, and operation. `refresh` only lists it, shows its help, routes calls addressed to `project_overview`, and returns its result; the item itself validates and writes. Content and organization rules from the earlier design remain: `AGENTS.md` is a brief always-loaded guide; the index is the map of existing workspace documents and rules, and only `AGENTS.md` refers to it. Formatting rules that a deterministic check can decide are enforced by the item's lint script before any write.

## Parameters and invocation

The agent selects the item with the registered item name `project_overview` in a `refresh` tool call and passes parameters the item defines. `refresh list` and `refresh help` report the item name, owner, description, and parameter list; the parameter definition is part of this item's registration.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `files` | array of objects, each `{ "path": string, "content": string }` | No | New or replacement content for `AGENTS.md` and/or `.dsh/workspace/index.md`. `path` must be exactly one of those two owned paths; another path is refused by the item. `content` is the complete Markdown document to validate and write. |

Calling `project_overview` without `files` reconciles from the current workspace: it creates missing pieces, validates existing pieces with the lint script, and updates the index when indexed workspace documents changed. There is no separate `init` parameter or `init` action: initialization of missing files is an internal path of the same call. There is no separate `check` action: every call validates with the lint script before any write.

Example calls (tool parameters, not host commands):

- Discover: `refresh` with `list`; `refresh` with `help` and item `project_overview`.
- Reconcile from the workspace: `refresh` with item `project_overview` and no `files`.
- Submit both documents: `refresh` with item `project_overview` and `files` containing `AGENTS.md` and `.dsh/workspace/index.md`.

The item only accepts the two paths it owns and only operates inside the calling agent's registered workspace.

## Initialization and update behavior

Every `project_overview` call reads the current workspace as the source of truth and handles the two documents independently, so one call covers mixed states.

- **`AGENTS.md`.** When `AGENTS.md` is missing and `files` supplies it, the item lints and writes the submitted document. When it is missing and no content is submitted, the item generates a brief initial draft from the workspace's actual conventions, layout, and workflow, then lints and writes it. When it exists and `files` supplies new content, the item lints the submitted document, writes it only if the bytes differ, and reports unchanged without writing when identical. When it exists and no content is submitted, the item lints the existing document and returns any format diagnostics plus the content rules; it does not silently rewrite the agent's prose. When the existing document violates mechanical format rules, the result lists violated rules and correction guidance, and the agent resubmits a whole rewritten document.
- **Workspace index.** When `.dsh/workspace/index.md` is missing, the item creates it from workspace documents that actually exist under `.dsh/workspace/docs/`, grouped under headings and linked with brief descriptions, and creates `.dsh/workspace/docs/` when needed. When the index exists and `files` supplies new content, the item lints the submitted content and writes it when changed. When the index exists and no content is submitted, the item updates entries when actual workspace documents no longer match the index, lints the resulting content, and writes only when changed. It does not invent rules; an index with no documents yet states that plainly.
- **Generated content and removal.** FWK-generated starter content or derived index content is archived before being replaced or removed when the workspace change makes it obsolete, and the result reports the removal. The item does not silently delete workspace documents the agent did not ask to remove.
- **Unchanged calls and recovery.** When the covered workspace state matches the recorded `project_overview` state and no submitted content differs, the call reports every piece unchanged and writes nothing, including `.dsh/state.json`. If an earlier call was interrupted, calling `project_overview` again continues from the current workspace: compliant matching pieces stay, missing pieces are created, and submitted compliant changes are written. Every actual write reports whether it was a creation, update, or removal.

## Content and organization rules

These rules keep the earlier content and organization design. They are writing rules the item states to the agent and the agent must follow; only the mechanical formatting subset in the next section is hard-checked by the lint script.

For `AGENTS.md`: the whole `AGENTS.md` is the document governed by rules, with no tail-appended guide region; keep it brief and for every session; organize conventions, layout, and workflow under headings and subheadings; state each instruction as an imperative and give the reason where it affects judgment; point to `.dsh/workspace/index.md`; do not copy detailed rules and do not invent rules; state only conventions, layout, and workflow that actually exist in the current workspace.

For `.dsh/workspace/index.md`: it is ordinary Markdown organized by headings and subheadings; each entry names the topic briefly, links an existing workspace document or rule, and says when to read it; keep rule text in the linked document instead of copying it; list only documents that actually exist and state plainly when there are none yet; only `AGENTS.md` refers to it, and it is not injected into every request.

The examples show form, not universal text; the wording belongs to each workspace.

```markdown
# AGENTS

## Conventions
Run `writing_lint` before publishing a document, because published documents must follow the fixed style. Read the referenced style rule before changing it.

## Layout
Keep detailed rules in their dedicated workspace documents. Find them through `.dsh/workspace/index.md`; this file keeps only what every task needs.

## Workflow
Read `.dsh/workspace/index.md` before changing conventions or running checks, because it identifies the detailed rule and the tool that applies.
```

```markdown
# Workspace index

## Documentation
### Writing standards
- [Documentation style](docs/writing-style.md): read before editing a published document; lists the required checks and the `writing_lint` rule.
```

Workspace rules are ordinary workspace documents; there is no separate rule store or rule format. Full rules, procedures, examples, and check requirements live in dedicated Markdown documents under `.dsh/workspace/docs/`, indexed but kept out of the instruction baseline until opened. A rule that names a tool, such as `writing_lint`, sits beside the explanation of what that tool checks.

## Mechanical format lint

The `project_overview` item owns a deterministic lint script for the mechanical formatting rules of `AGENTS.md` and `.dsh/workspace/index.md`. The script is part of the item's validation logic; it is not a model tool, not a `/` host command, and is not exposed through `refresh list` as another item. It reads file bytes and reports only what it can decide deterministically.

| Rule ID | File | Check |
|---|---|---|
| `P1` | both | Target path is exactly an owned path (`AGENTS.md` or `.dsh/workspace/index.md`) and content is valid UTF-8 text without NUL bytes. |
| `P2` | both | Line feeds are `LF` only (no `CRLF`), and the file ends with exactly one trailing newline. |
| `P3` | both | Each prose paragraph occupies one physical line; no two adjacent non-blank prose lines form one paragraph. Headings, list items, table rows, and fenced blocks are exempt. |
| `P4` | both | Markdown headings start at one H1 as the first non-blank content, heading levels increase by at most one, no heading level is skipped, and no heading text is empty. |
| `P5` | both | Fenced code blocks are balanced: every opening fence has a closing fence with the same marker character and at least the same length. |
| `P6` | `AGENTS.md` | The document contains a Markdown link whose resolved workspace-relative target is `.dsh/workspace/index.md`. |
| `P7` | `AGENTS.md` | The legacy FWK managed guide region markers (`<!-- workspace-index:begin -->` ... `<!-- workspace-index:end -->`) do not appear; this checks the marker block only and does not judge prose. |
| `P8` | `.dsh/workspace/index.md` | Every local Markdown link in an entry resolves to an existing file under `.dsh/workspace/docs/` inside the workspace, with no path escaping the workspace. |
| `P9` | `.dsh/workspace/index.md` | Every Markdown list item in an entry section contains a link and non-empty descriptive text in the same item. |

Call timing: every `project_overview` call runs the lint script on each target document before comparing or writing it. The script runs on submitted content, on generated or derived content, and on existing content when the item validates it. A file that fails any rule produces no write; a compliant changed file in the same call may still be committed, and unchanged compliant files stay untouched.

Failure diagnostics: each violation reports the rule ID, the file path, the line number when the rule is line-addressable, a concrete message naming the violated rule, and correction guidance. The result marks that target as `rule-violation`; existing bytes stay unchanged and the item reports that the write was blocked. The `project_overview` state entry is updated only after an actual successful write to covered files.

Rules the lint script does not check: content and organization qualities that require semantic judgment, including whether the guide is brief and for every session, whether instructions are imperatives with reasons, whether rules were invented, whether content reflects actual workspace conventions, layout, and workflow, whether entries describe the topic briefly and say when to read it, whether rule text was copied into the index, whether an empty index states that plainly, and whether a prose passage is a tail-appended guide region beyond the legacy markers in `P7`. The lint script does not claim to check these, and this design adds no check beyond the mechanical rules above and no safety mechanism beyond blocking a write that fails them.

## Results and state update

Each call returns per target path: owner (`FWK`), item (`project_overview`), target path, outcome (`created`, `updated`, `unchanged`, `removed`, `blocked`, or `rule-violation`), lint diagnostics with rule IDs and correction guidance, and whether the `project_overview` state entry was updated. On a compliant write the result reports the state comparison (`matched`, `changed`, or `unrecorded`) and the state update.

The `project_overview` entry in `.dsh/state.json` records a `sha256` over this item's coverage: `AGENTS.md` and the `.dsh/workspace/` subtree under the workspace root, following the computation in [refresh state.json](refresh-state-json.md). At the start of every call the item reads the entry, computes the current coverage hash, and compares it with the recorded value. A missing entry is `unrecorded`; a differing value means the covered content changed or was modified externally, so the item revalidates covered documents and reports the change; a matching value with identical content reports unchanged and writes nothing. After every successful creation, update, removal, or archive in covered content, the item atomically updates only its own entry in `.dsh/state.json` on the same commit path; a failed write leaves the entry untouched and reports the failure. Other subcommands' entries are preserved and never modified by this item.

## Assumptions awaiting decision

- The item name `project_overview` and the `.dsh/state.json` key `project_overview`.
- The state file location `.dsh/state.json` and its JSON structure as defined in [refresh state.json](refresh-state-json.md).
- The `files` parameter name and item shape `{ path, content }`; no separate `init`, `check`, or `action` parameter.
- The lint script rule IDs `P1`–`P9` and the exact mechanical check set, including one-H1 heading structure, one-line paragraphs, and index links resolving under `.dsh/workspace/docs/`.
- `project_overview` coverage as `AGENTS.md` plus the `.dsh/workspace/` subtree, hashed as described in [refresh state.json](refresh-state-json.md).
