# refresh project_overview subcommand

English | [中文](refresh-project-overview.zh.md)

Status: first slice implemented in `packages/uitstalie/refresh` (validation-only item, P1-P9 lint, project_overview state entry); awaiting review | Corrected 2026-12-31 per user clarification; first slice implemented 2026-12-31 | Source: the user directed that the FWK design be split by subcommand and that checking of `AGENTS.md` and `.dsh/workspace/index.md` be designed first as `refresh project_overview`; the user further clarified that the design only fixes document collaboration rules and locations: the agent writes `AGENTS.md` and `.dsh/workspace/index.md` itself with ordinary workspace file tools and then runs `refresh project_overview` to validate them, and `project_overview` only validates and never generates, writes, updates, archives, deletes, or modifies documents. Content and organization rules keep the earlier design, mechanical format rules are hard-checked by a lint script that only reports diagnostics, and per-subcommand `sha256` values live in a separate `.dsh/state.json`. This document designs only this subcommand; [Tool-first FWK redesign](fwk-tool-first.md) owns the master command shell and [refresh state.json](refresh-state-json.md) owns the state file. The first slice is implemented in `packages/uitstalie/refresh` and verified with isolated composition tests; the item still writes no documents.

> Status update (2026-12-31): superseded by [FWK refresh tool design](fwk-refresh-design.md); kept as a historical record only. The new design keeps the parameterless, read-only `project_overview` item and the P1-P9 rules, but its return changes to `status`/`message`; it no longer returns `valid`, `targets`, `diagnostics`, `state`, `comparison`, or similar fields, and it neither reads nor writes `.dsh/state.json`. The replacement is implemented in source. The body of this document remains unchanged as history.

## Scope

`project_overview` is FWK's built-in sub-maintenance item registered with the single `refresh` tool. It reads and validates two workspace documents: `AGENTS.md` at the workspace root, and `.dsh/workspace/index.md` (the workspace index). It is one item among the items `refresh` lists; it is not a separate model tool, not a `/` host command, and registers no tool of its own.

The item owns its validation logic, writing rules, and result reporting. `refresh` only lists it, shows its help, routes calls addressed to `project_overview`, and returns its result. The agent writes the two documents with ordinary workspace file tools, creates or updates directory structure and other workspace documents itself, and then calls `refresh` with item `project_overview` to validate the documents as they exist on disk. The item never generates, writes, updates, archives, deletes, or modifies any document, directory, or state entry other than its own validation state entry described below. Content and organization rules from the earlier design remain the agent's writing rules; formatting rules that a deterministic check can decide are enforced by validation.

## Parameters and invocation

The agent selects the item with the registered item name `project_overview` in a `refresh` tool call. `refresh list` and `refresh help` report the item name, owner, description, and parameter list; the item defines no parameters, so calling it validates both documents as they currently exist on disk. There is no `files`, `content`, `path`, or rewrite parameter, and no separate `init`, `update`, or `check` action.

Example calls (tool parameters, not host commands):

- Discover: `refresh` with `list`; `refresh` with `help` and item `project_overview`.
- Validate: `refresh` with item `project_overview` after writing `AGENTS.md` and `.dsh/workspace/index.md` with ordinary file tools.
- Re-validate: after correcting a reported diagnostic with ordinary file tools, call `refresh` with item `project_overview` again.

The item reads only the two owned paths inside the calling agent's registered workspace and never modifies them.

## Validation behavior

Every `project_overview` call reads the two documents as they exist on disk and validates them independently, so one call covers mixed states. It reports validation outcomes and diagnostics; it never repairs or rewrites anything.

- **`AGENTS.md`.** When the file is missing, the result reports validation failure with a `missing` outcome and diagnostic; the item does not create it. When the file exists, the item runs the mechanical format lint below and reports `valid` or `rule-violation` with diagnostics. It does not rewrite prose, generate an initial draft, or accept replacement content through the call.
- **Workspace index.** When `.dsh/workspace/index.md` is missing, the result reports validation failure with a `missing` outcome and diagnostic; the item neither creates the index nor creates `.dsh/workspace/docs/`. When the file exists, the item runs the same lint and reports `valid` or `rule-violation`. It does not add, remove, or update entries based on workspace documents, and the agent maintains index entries.
- **Both documents validated.** Each target reports its own outcome; validation passes only when both documents exist and pass the lint rules. A missing document, a format violation, or a content correction still to be made is a validation failure or diagnostic for the agent to fix with ordinary file tools, never an automatic repair.
- **No document writes and no automatic repair.** Regardless of the outcome, the item writes no document, creates or removes no directory, archives or deletes nothing, and does not update index entries. The only write this item may perform is its own state entry in `.dsh/state.json` when validation passes and the covered content differs from the recorded digest.

## Content and organization rules

These rules keep the earlier content and organization design and remain writing rules the agent follows when writing the two documents. The item states them in its help and validation guidance; they are not an automated semantic check, and only the mechanical formatting subset in the next section is hard-checked.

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

Workspace rules are ordinary workspace documents; there is no separate rule store or rule format. Full rules, procedures, examples, and check requirements live in dedicated Markdown documents under `.dsh/workspace/docs/`, indexed but kept out of the instruction baseline until opened. The agent writes these documents and index entries with ordinary workspace file tools. A rule that names a tool, such as `writing_lint`, sits beside the explanation of what that tool checks.

## Mechanical format lint

The `project_overview` item owns a deterministic lint script for the mechanical formatting rules of `AGENTS.md` and `.dsh/workspace/index.md`. The script is part of the item's validation logic; it is not a model tool, not a `/` host command, and is not exposed through `refresh list` as another item. It reads file bytes and reports only what it can decide deterministically; it writes no file.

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

Call timing: every `project_overview` validation call runs the lint script on each present document before reporting its result. A missing document reports `missing` without lint. The script reads bytes only and runs on the current files as written by the agent; it never runs as a write precondition because the item performs no document write.

Failure diagnostics: each violation reports the rule ID, the file path, the line number when the rule is line-addressable, a concrete message naming the violated rule, and correction guidance. The result marks that target as `rule-violation`; validation fails, no document is written, and the `project_overview` state entry is not updated. The agent corrects the document with ordinary file tools and calls `project_overview` again. A missing file reports a `missing` diagnostic with the same no-write and no-state-update behavior.

Rules the lint script does not check: content and organization qualities that require semantic judgment, including whether the guide is brief and for every session, whether instructions are imperatives with reasons, whether rules were invented, whether content reflects actual workspace conventions, layout, and workflow, whether entries describe the topic briefly and say when to read it, whether rule text was copied into the index, whether an empty index states that plainly, and whether a prose passage is a tail-appended guide region beyond the legacy markers in `P7`. The lint script does not claim to check these, and this design adds no check beyond the mechanical rules above and no safety mechanism beyond reporting diagnostics and withholding the state entry update on failure.

## Results and state update

Each call returns per target path: owner (`FWK`), item (`project_overview`), target path, outcome (`valid`, `rule-violation`, or `missing`), lint diagnostics with rule IDs, line numbers, messages, and correction guidance, and the state comparison and update. Validation passes only when both targets report `valid`.

The `project_overview` entry in `.dsh/state.json` records a `sha256` over this item's coverage: `AGENTS.md` and the `.dsh/workspace/` subtree under the workspace root, following the computation in [refresh state.json](refresh-state-json.md). At the start of every call the item reads the entry, computes the current coverage hash, and compares it with the recorded value. A missing entry is `unrecorded`; a differing value is `changed`; a matching value is `matched`. When validation passes and the coverage digest differs from the recorded value or the entry is absent, the item atomically writes only its own entry in `.dsh/state.json` with the new digest and timestamp; it writes no document. When validation fails because a document is missing or violates a rule, the item writes no document and does not update its state entry, and reports the failure. When validation passes and the digest matches, it reports unchanged and writes nothing, including `.dsh/state.json`. A malformed state file or failed state write is reported as an explicit failure, and no document is written. Other subcommands' entries are preserved and never modified by this item.

## Assumptions awaiting decision

- The item name `project_overview` with no item parameters, and the `.dsh/state.json` key `project_overview`.
- The validation-only semantics: no `files`, `content`, or `path` parameter, no document write, no generation, no automatic index update, and no archive, delete, or directory creation.
- Outcome names `valid`, `rule-violation`, and `missing`, with diagnostics carrying rule ID, path, line when addressable, message, and correction guidance.
- The lint script rule IDs `P1`–`P9` and the exact mechanical check set, including one-H1 heading structure, one-line paragraphs, and index links resolving under `.dsh/workspace/docs/`.
- The state file location `.dsh/state.json` and JSON structure as defined in [refresh state.json](refresh-state-json.md), with the entry updated only when validation passes and coverage differs from the recorded digest.
- `project_overview` coverage as `AGENTS.md` plus the `.dsh/workspace/` subtree, hashed as described in [refresh state.json](refresh-state-json.md).
