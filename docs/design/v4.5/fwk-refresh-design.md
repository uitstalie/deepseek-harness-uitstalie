# FWK refresh tool design

English | [中文](fwk-refresh-design.zh.md)

Status: v4.5 deliverable design, awaiting approval for implementation; design document only, no product code changed | 2026-12-31 | Source: the user asked to rewrite the FWK `refresh` tool design and land it as a v4.5 deliverable design document. This document replaces [Tool-first FWK redesign](fwk-tool-first.md) and [refresh project_overview subcommand](refresh-project-overview.md), and wholly withdraws [refresh state.json](refresh-state-json.md): `refresh` performs read-only validation only and neither reads nor writes `.dsh/state.json`.

## Responsibilities

`refresh` is a read-only validation tool for the current workspace's documents; it is not a maintenance command, keeps no validation history, and records no progress for later refreshes. Its only built-in validation item, `project_overview`, checks the content of `AGENTS.md` and `.dsh/workspace/index.md`, and probes whether local link targets in the index that point to `.dsh/workspace/docs/` exist. The agent creates and edits these documents with ordinary file tools and then calls the tool to check them.

The tool does not write documents, create directories, repair content, or save state, and it does not change this call's conclusion based on an earlier result. Every call reads only the current disk content and returns the result of this call; it does not read the body of a linked document.

## Calls

`refresh` is still one model tool with three kinds of call.

- `list`: lists the available validation items.
- `help` with `item`: describes one validation item's parameters and purpose.
- `item` with optional `params`: runs that validation item. `project_overview` defines no parameters.

A `project_overview` call reads the content of `AGENTS.md` and `.dsh/workspace/index.md` and checks whether local link targets in the index exist (probing targets only, without reading their bodies). It accepts no file content, path, or rewrite parameters and implicitly writes no file.

## Return contract

Each validation-item call returns only two fields.

```json
{
  "status": "ok",
  "message": "project_overview passed: AGENTS.md and .dsh/workspace/index.md comply with the rules."
}
```

- `status` has only two definite values: `ok` means both documents exist and pass all checks; `needs_changes` means at least one document is missing or has a rule violation.
- `message` is the complete prompt text for the caller: on success it states that the checks passed; when changes are needed it lists each file, line number (when applicable), rule, and concrete fix. Missing targets must also be named here.
- A validation-item call no longer returns `valid`, `targets`, `diagnostics`, `state`, `comparison`, `updated`, a summary, a timestamp, or any other field.
- A read failure or internal tool error is returned as an ordinary tool error and is not disguised as `needs_changes`.

`list` returns validation-item names, owners, and descriptions; `help` returns the name, owner, description, parameters, and writing rules (`writingRules`). Neither is a validation result, and neither reads or writes any state; `list` does not expand individual writing rules.

## Validation-item registration contract

A validation item provides read-only validation only; it does not provide document writing or arbitrary operations. Its registration declaration contains only the name, owner, description, parameters, and writing rules (`writingRules`). Its validation function has the fixed return type `{ status: "ok" | "needs_changes", message: string }`; it no longer returns arbitrary JSON and no longer provides `ownedPaths`, `render`, or custom result rendering. The shell displays `message` directly and shows `writingRules` through `help`. Read failures and internal errors are thrown as tool errors and are not folded into `needs_changes`.

## project_overview

`project_overview` is the only built-in FWK validation item. It checks `AGENTS.md` and `.dsh/workspace/index.md` under the workspace root and whether local link targets in the index that point to `.dsh/workspace/docs/` exist (probing targets only, without reading their bodies), then combines the results into one overall status and one prompt text.

- When a target is missing, the status is `needs_changes`, and the prompt text names the missing file and the content the agent should write.
- When a target exists, the mechanical format checks run; when violations are found, the prompt text lists the file, line number, rule, and fix.
- The status is `ok` only when both documents exist and pass all checks.
- Validation does not modify or create any file, does not read or write `.dsh/state.json`, and does not compare against a previous summary.

## Writing rules

The content is agent workspace documents written with ordinary file tools; the content and organization requirements below appear as writing guidance in `help` and the prompt text and do not pretend to be automatic semantic judgments.

`AGENTS.md` should be short and oriented to every session; organize conventions, layout, and workflow by heading; write instructions in the imperative mood and state the reason when it affects judgment; point to `.dsh/workspace/index.md`; state only conventions that actually exist in the current workspace.

`.dsh/workspace/index.md` is ordinary Markdown organized by headings; each entry briefly states its topic, links to an actual workspace document, and says when to read it; keep rule bodies in the linked documents; list only documents that actually exist; it is not automatically injected into every request.

The following mechanical rules are checked by `project_overview`, and the prompt text uses these rule numbers.

| Rule | File | Check |
|---|---|---|
| P1 | Both | The target is the corresponding path, and the content is valid UTF-8 text without NUL. |
| P2 | Both | Uses LF newlines only and ends with exactly one newline. |
| P3 | Both | Each body paragraph occupies one physical line; adjacent non-empty body lines cannot form the same paragraph. |
| P4 | Both | The single H1 appears before the first non-empty content; heading levels do not skip a level; heading text is non-empty. |
| P5 | Both | Fenced code blocks are balanced, and the closing fence is not shorter than the opening fence. |
| P6 | `AGENTS.md` | Contains a Markdown link to `.dsh/workspace/index.md`. |
| P7 | `AGENTS.md` | Does not contain the old `workspace-index:begin/end` managed-region markers. |
| P8 | `.dsh/workspace/index.md` | Every local link points to an existing file under `.dsh/workspace/docs/` inside the workspace and does not leave the workspace. |
| P9 | `.dsh/workspace/index.md` | Every item list entry contains a link and non-empty explanatory text in the same item. |

## Removed mechanisms

This design explicitly removes the following and keeps none of it in the `refresh` contract, return values, or execution path for compatibility:

- `.dsh/state.json` and its version, entries, summaries, write times, and atomic replacement.
- Per-subcommand summaries, comparison between unrecorded, changed, and matched, and updating state from the comparison.
- `comparison`, `updated`, summary timestamps, per-target status arrays, and the “state updated” notice in returns.
- The workspace serialization queue, locks, and write-failure handling introduced to write state itself.
- The convention that treats `refresh` as a maintenance command and lets validation items write documents or perform side effects.

The old `.dsh/state.json` file is no longer read or written by this tool and takes no part in validation; this design does not require automatically deleting an existing file in a workspace.

## Disposition of related tools and the legacy kernel

This draft rewrites only `refresh`; `refresh` no longer carries the retirement operation for knowledge entries, and the old shared `refresh-core` kernel is no longer used. Following the direction already set by the FWK master design:

- `workspace_index` retires: it no longer generates global or workspace indexes or the `AGENTS.md` pointer block; the agent writing `AGENTS.md` and `.dsh/workspace/index.md` with ordinary file tools takes over those duties.
- `manage_rules` and `manage_skills` retire once ordinary workspace documents cover the rules they currently serve; native skills are outside this replacement.
- `agent-instructions-plus` no longer injects `.dsh/rules` or other rule blocks into the instruction baseline; it remains a generic context-source seam, and other context sources are handled separately.
- `refresh-core` retires and the new `refresh` does not depend on it; global memory's `refresh_global` keeps its own tool scope, and if it still uses the old kernel it is decoupled in a later implementation.
- `doctor` can remain a host read-only diagnostic, not an FWK model tool; `refresh` is FWK's only model tool.

## Implementation and documentation impact (pending approval)

Implementation changes only the `refresh` contract and implementation: `project_overview` returns only `status`/`message` and drops state reads and writes; the shell drops the serialization queue, arbitrary results, and custom rendering; the registration interface drops `ownedPaths` and `render`; the mechanical checks in `lint.ts` stay unchanged except for adding link-existence probing. The state file and state-only exports and errors are deleted, and related tests are updated.

The documentation sync scope includes the READMEs of `refresh`, `fwk-core`, and `uitstalie`, package/localization/tool-catalog generated entries, related Web snapshots, and v4.5's `fwk-tool-first`, `refresh-project-overview`, `refresh-state-json`, and the index; text in `knowledge-refresh-and-refresh-global` that still says the new `refresh` consumes `workspaceTerms` must be changed to say it no longer applies.

## Relationship to earlier designs

This draft replaces the old FWK master tool design and the `project_overview` subcommand design, and supersedes the old retirement meaning of `refresh`. The old state-file design is wholly withdrawn and is no longer retained as a design. At implementation, this draft deletes the return fields, state reads and writes, and related tests, keeping only document validation and prompt text; changes to product code and repository docs follow separate instructions. The model-visible `refresh` description should also be shortened to: call a validation item to check workspace documents; after the call, decide from the status and prompt text only whether to edit with ordinary file tools.

In the repository, the originals [fwk-tool-first](fwk-tool-first.md) and [refresh-project-overview](refresh-project-overview.md) remain as historical records marked as replaced by this document; [refresh-state-json](refresh-state-json.md) remains as a historical record marked wholly withdrawn and is no longer a design basis. Implementation and documentation synchronization follow this document.
