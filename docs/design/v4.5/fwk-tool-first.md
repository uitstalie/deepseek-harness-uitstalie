# Tool-first FWK redesign

English | [中文](fwk-tool-first.zh.md)

Status: complete redesign draft for the whole FWK; awaiting review; no implementation | Rewritten per user corrections on 2026-12-31 | Source: the user rejected the earlier FWK design and implementation, dropped those changes, and directed that the whole FWK be redesigned by usage scenario; on 2026-12-31 the user corrected the core conclusions: the agent prefers using the refresh tool to operate these FWK documents, writing rules are defined by each document's owner, AGENTS.md is rewritten under its rules, and one uniform `sha256` ID marks the state of the whole .dsh to detect changes or modification; the user then directed that `refresh` behave like a CLI master command, where `list` shows how many sub-maintenance items exist and the agent operates each item through `refresh` parameters. This document supersedes earlier FWK target design, including the five-tool and two-tool drafts in this file's history and the FWK target parts of older records. It changes no code, configuration, package README, or workspace data.

## Conclusion

FWK exposes exactly one model-facing tool: `refresh`. The agent prefers using `refresh` to operate FWK-managed documents: create, modify, correct, and organize `AGENTS.md`, `.dsh/workspace/index.md`, and indexed workspace documents and rules. Before committing, `refresh` validates the content the agent submits against the writing rules defined by that document's owner; compliant content is written and the state ID is updated, and noncompliant content returns the specific violated rules with actionable correction guidance so the agent can revise and submit again. Initialization when required files are missing is a path inside `refresh`, not a second tool.

`refresh` takes the form of a CLI master command: the tool prompt is a short master-command rule, and the work is divided into sub-maintenance items. `refresh` accepts tool parameters (JSON Schema tool parameters, not a `/` host command); a `list` request shows how many sub-maintenance items the current workspace has, and other parameters select one sub-maintenance item and operate it. Each sub-maintenance item is defined and registered by a subplugin or owner: FWK registers its built-in items for `AGENTS.md` and `.dsh/workspace/index.md`, and other owners register items for the workspace documents and rules they own. The agent calls `list`, picks the item that maintains the target documents or rules, and operates that item under its owner's writing rules.

Guide, index, workspace documents, rules, topic directories, archive, and diagnostics remain pieces inside FWK with different jobs and formats. Each document's writing rules belong to its owner: FWK defines the writing rules for `AGENTS.md` and `.dsh/workspace/index.md`, while each owner subplugin defines the writing rules for its own workspace files and registers its sub-maintenance items and rules with `refresh`. The agent does not need to understand these internal divisions first; it can call `list` to see which sub-maintenance items exist and who defines them, then hand the content to submit or correct to `refresh` and revise according to the rule diagnostics it returns.

Rules are workspace content now, not a separate library or injection layer. They live as ordinary workspace documents and are managed through `.dsh/workspace/index.md`. The reference chain is one-way: native-loaded `AGENTS.md` refers to `index.md`, and `index.md` lists and organizes the workspace documents, including rules. Only `AGENTS.md` is automatically loaded; `index.md` is referenced by `AGENTS.md` and is not injected. The agent reads the index and referenced documents with ordinary workspace reads on demand.

## One tool, reconciled per piece

| Tool | Agent situation | What the call does | What the agent gets back |
|---|---|---|---|
| `refresh` | The agent wants to create or correct `AGENTS.md`, the index, or a workspace document; FWK documents are missing, violate writing rules, or workspace content changed | Read the current workspace and `.dsh` state ID; validate the target path and content the agent submitted against that file owner's writing rules; create, update, or remove compliant content, and reject noncompliant content with the violated rules listed; initialize from actual workspace content when missing and not submitted | Created, updated, unchanged, removed, blocked, or rule-violation outcomes with paths, the specific violated rules, correction guidance, and the state ID |

One call handles mixed states. A workspace with `AGENTS.md` but no index gets only the index created; a workspace whose index exists but whose workspace documents changed gets its index updated; when the agent submits noncompliant content, `refresh` refuses that write and returns rule diagnostics while already compliant pieces and untouched files stay unchanged. The caller does not need to decide first whether the workspace is initialized: every call reads the workspace and state ID and decides per piece.

`refresh` derives the workspace from the calling agent's registered workspace. It accepts only target paths and content or changes submitted by the agent inside that workspace, never another workspace or an out-of-workspace path. The agent submits new, corrected, or replacement content for a FWK document through `refresh`; `refresh` is the preferred path for writing and validating these documents, and the agent does not need to decide which storage piece to edit.

The content the agent submits is validated against its document's writing rules before commit. One tool surface thus lets the agent express what to write and lets the tool tell the agent which rule was violated and how to correct it when the document itself does not meet the rules, instead of only reporting that a file differs. A separate `init` is no longer needed: starting empty and correcting under the rules both sit inside the same `refresh` call path.

## Sub-maintenance items and `list`

`refresh` resembles a CLI master command: the model sees one short command rule, while the work is divided into sub-maintenance items. A sub-maintenance item is a unit defined and registered by a subplugin or owner that maintains a set of workspace documents and rules; for example, FWK's built-in items maintain `AGENTS.md` and `.dsh/workspace/index.md`, and other owners' items maintain the workspace documents and rules they own. The sub-maintenance items available in a workspace are the mounted owner registrations for that workspace, not a fixed list hard-coded in FWK.

`list` is a behavior of `refresh`: it returns the current workspace's sub-maintenance items and their total count. For each item it shows which owner defines it, which workspace documents and rules it maintains, and what the agent needs to obtain that item's writing rules and how to operate it, such as the owner-registered rule summary and the location of the detailed rules or operation guidance. `list` only reads and reports; it writes no document and does not change the state ID.

To operate an item, the agent passes `refresh` parameters that select that sub-maintenance item and carry the content or change to commit; the selected item validates and writes under its owner's writing rules. Selecting and operating an item is a `refresh` tool call with parameters, not a `/refresh` host command. The design fixes this behavior and adds no operation or field beyond `list`, selecting an item, and submitting content or changes.

## What FWK has now and what the redesign replaces

The current source still contains the earlier FWK implementation. The redesign covers all of it, including the tools that already ship.

| Area | Current implementation | What the redesign replaces it with |
|---|---|---|
| Always-on guidance | `agent-instructions-plus` appends `.dsh/rules` to the native instruction baseline; `workspace_index` edits a pointer block in `AGENTS.md` | Native `AGENTS.md` loading remains unchanged. FWK adds no rules injection layer and stops appending `.dsh/rules` or any rules block to every request. `AGENTS.md` is a whole document governed by FWK writing rules and rewritten by the agent through `refresh`, with no tail-appended guide region; `workspace_index` no longer writes that file. |
| Workspace index and rules | `workspace_index` regenerates project maps from a registry; `manage_rules` and `manage_skills` write separate `.dsh/rules` and `.dsh/skills` stores; `agent-instructions-plus` loads `.dsh/rules` | Rules become ordinary workspace documents under `.dsh/workspace/docs/`, managed as entries of `.dsh/workspace/index.md`. `refresh` validates index content submitted by the agent against the FWK index writing rules and creates or updates it when missing or when the workspace differs. No registry generates it, no separate rules store or format remains, and rules never enter the instruction baseline. |
| Organizing documents and directories | No model tool for directories; the earlier redesign exposed document and directory CRUD tools and proposed fixed zones | Document and directory organization happens through `refresh` submissions or ordinary workspace operations; `refresh` validates against each owner's writing rules and introduces no separate directory descriptor registry. Topic directories stay real directories. |
| Replacing obsolete guidance | `refresh` retires workspace rules, skills, and terms; `refresh_global` retires global memory; shared `refresh-core` owns candidates, TTL, versions, digests, archive, and audit | The single `refresh` now means validating and committing FWK documents, keeping workspace documents and the index consistent, and maintaining the `.dsh` state ID; the earlier retirement meaning is retired. When generated content has become obsolete because the workspace changed, `refresh` removes it through its internal archive. Global memory keeps its own tools and scope; no shared refresh kernel remains. |
| Diagnostics | `doctor` tool and `/doctor` command read contribution and plugin state | Not part of the FWK model tool surface. The host diagnostic remains as `/doctor`, read-only and carrying no rules; `refresh` returns the rule violations and correction guidance the agent needs in its own result. |

Old package READMEs, generated catalogs, and older design records describe the current implementation truthfully until replacement code lands. This document is the sole target design for the whole FWK.

## Writing rules are owned by document owners

### FWK defines the writing rules for AGENTS.md and index.md

FWK defines the writing rules for `AGENTS.md` and `.dsh/workspace/index.md` and registers them as its built-in sub-maintenance items with `refresh`, so `list` shows these items' owner, the documents and rules they maintain, and the writing rules and operation guidance the agent obtains. `refresh` validates the `AGENTS.md` and index content the agent submits against these rules.

Writing rules for `AGENTS.md`: the whole `AGENTS.md` is a document governed by rules, with no tail-appended guide region; keep it brief and for every session, organize conventions, layout, and workflow under headings and subheadings; state each instruction as an imperative and give the reason where it affects judgment; point to `.dsh/workspace/index.md`, do not copy detailed rules, and do not invent rules; state only conventions, layout, and workflow that actually exist in the current workspace. When the existing `AGENTS.md` violates these rules, `refresh` returns the specific violated rules and correction guidance and accepts the whole rewritten content the agent submits under the rules.

Writing rules for the index: `.dsh/workspace/index.md` is ordinary Markdown organized by headings and subheadings; each entry names the topic briefly, links an existing workspace document or rule, and says when to read it; keep rule text in the linked document instead of copying it; list only documents that actually exist and state plainly when there are none yet; only `AGENTS.md` refers to it, and it is not injected into every request.

### The tool prompt is a short master-command rule

`refresh`'s description is a short master-command rule for the model. It states what the tool is for, that `list` shows the workspace's sub-maintenance items and their total count, and that parameters select and operate one item under its owner's writing rules; it points to each item's owner information and referenced documents instead of copying detailed rules into the prompt:

"Use `refresh` to maintain this workspace's FWK documents and rules. Call `refresh` with `list` to see the workspace's sub-maintenance items and their total count; each item's owner and information say which documents and rules it maintains, its writing rules, and how to operate it. Select an item with `refresh` parameters and submit content or changes to operate it under that owner's writing rules: compliant content is written and the `.dsh` state ID updated, and noncompliant content returns the violated rules and correction guidance without writing. Call `refresh` to initialize missing guide or index content. Do not copy detailed rules into `AGENTS.md` or the index."

`writing_lint` shows the same form of rule at the point of action: "Use `writing_lint` to check a document before publishing it, because published documents must follow the fixed style. Read the referenced style document through the workspace index for the rules it checks."

### Writing rules for other workspace files are defined by their owners

Except for `AGENTS.md` and `.dsh/workspace/index.md`, writing rules for other workspace files, including workspace documents and rules, are defined by their owner subplugins and registered and aggregated into `refresh`. Each owner states those files' writing rules, sources, and organization requirements; `refresh` includes them in the prompt and validates the content the agent submits against them. FWK writing rules for `AGENTS.md` and the index are not generalized to all workspace documents. When detailed rule explanations are needed, the owner leaves the text in referenced workspace documents and the prompt gives only the brief rule and its reason.

### `AGENTS.md` holds the brief always-loaded guide

Native full injection and nearest-file behavior stay unchanged. FWK adds no rules injection layer. `AGENTS.md` is a whole document governed by FWK writing rules and rewritten by the agent through `refresh`, with no tail-appended guide region; when the existing `AGENTS.md` does not meet the rules, `refresh` gives actionable correction diagnostics and accepts a rewrite. A compliant guide is brief and for every session: group conventions, layout, and workflow under headings and subheadings; state each instruction as an imperative and add the reason where it helps the agent choose; point to `.dsh/workspace/index.md`, which is not automatically injected and is referenced only by `AGENTS.md`.

```markdown
# AGENTS

## Conventions
Run `writing_lint` before publishing a document, because published documents must follow the fixed style. Read the referenced style rule before changing it.

## Layout
Keep detailed rules in their dedicated workspace documents. Find them through `.dsh/workspace/index.md`; this file keeps only what every task needs.

## Workflow
Read `.dsh/workspace/index.md` before changing conventions or running checks, because it identifies the detailed rule and the tool that applies.
```

The wording belongs to each workspace. The example shows the form, not universal text.

### `index.md` holds the map and manages the workspace rules

`.dsh/workspace/index.md` is the management entry for workspace rules and other documents, and only `AGENTS.md` refers to it. It tells the agent what exists, where it lives, and when to open it. It is ordinary Markdown organized by headings and subheadings, not injected into every request. Each entry names the topic briefly, links a workspace document, and says when to read it. Rule text stays in the linked workspace document. The agent submits and corrects it through `refresh` under the FWK index writing rules.

```markdown
# Workspace index

## Documentation
### Writing standards
- [Documentation style](docs/writing-style.md): read before editing a published document; lists the required checks and the `writing_lint` rule.
```

### Workspace documents hold the detail, including rules

Workspace rules are ordinary workspace documents; there is no separate rule store or rule format. Full rules, procedures, examples, and check requirements live in dedicated Markdown documents under `.dsh/workspace/docs/`, indexed but kept out of the instruction baseline until opened. Writing rules for each workspace document are defined by the subplugin that owns it and aggregated into `refresh`; FWK does not set one uniform writing format for all workspace documents. A rule that names a tool, such as `writing_lint`, sits beside the explanation of what that tool checks.

## A uniform `sha256` state ID

FWK marks the state of the whole workspace `.dsh` with one uniform `sha256` ID and uses it to detect whether `.dsh` changed or was modified externally. The ID is stored in one state marker file `.dsh/fwk-state.json` under the workspace `.dsh` root, recording a `sha256` value; this is the only companion state file allowed by the design, and state marker files, digest headers, or state mirrors are no longer prohibited.

The coverage is the whole `.dsh` tree under the workspace root: `.dsh/workspace/index.md`, workspace documents and rules under `.dsh/workspace/docs/`, directories, and other `.dsh` content, hashed over relative paths and file contents together; the state marker file `.dsh/fwk-state.json` itself is excluded from the hash to avoid self-reference.

Update timing: after every `refresh` successfully commits a creation, update, removal, or archive inside `.dsh`, it atomically updates the ID on the same commit path; at the start of every `refresh` call it recomputes the current `.dsh` `sha256` and compares it with the recorded ID. A missing or differing ID means `.dsh` changed or was modified externally, so `refresh` revalidates relevant documents and reports the change; when the ID matches and content is unchanged, it reports unchanged without writing.

## How the single `refresh` works

Every call reads the workspace as the source of truth, recomputes the `.dsh` `sha256` state ID, and handles each document from the agent-submitted content and the actual current state.

- **`AGENTS.md`.** `refresh` validates the whole `AGENTS.md` content the agent submits against the FWK writing rules; compliant content is written and the state ID is updated, and noncompliant content returns the specific violated rules and correction guidance without writing the existing file. When `AGENTS.md` is missing, the agent may submit content through `refresh`, or `refresh` generates a brief initial draft from the workspace's actual conventions, layout, and workflow for the agent to inspect and correct. When existing content does not meet the rules, it likewise returns actionable correction diagnostics and accepts a rewrite, with no tail-appended guide region.
- **Workspace index.** When `.dsh/workspace/index.md` is missing, `refresh` creates it from workspace documents that actually exist, grouped under headings with briefly described links, and creates `.dsh/workspace/docs/` when needed. When the index exists, it validates index content the agent submits against the FWK index writing rules and updates it when documents, rules, links, or descriptions no longer match the workspace. It does not seed invented rules; an index with no documents yet states that plainly.
- **Workspace documents the agent submits.** When the agent submits or corrects workspace documents and rules through `refresh`, `refresh` validates them against the writing rules registered by that file's owner; compliant content is written and the state ID is updated, and noncompliant content returns the specific violated rules and correction guidance without writing. Workspace documents and rules are content the agent may author and are maintained by the agent through `refresh`; `refresh` updates index entries only when the agent submits or workspace changes require it.
- **Generated content and removal.** FWK-generated starter or summary documents are created when needed and regenerated when their source content changes. When the workspace change makes generated FWK content obsolete, or the agent submits a removal, `refresh` archives the removed generated bytes and reports the removal; it does not silently delete workspace documents the agent did not ask to remove.
- **State ID.** After every actual write, removal, or archive, `refresh` updates the `sha256` ID in `.dsh/fwk-state.json` on the same commit path; when a call starts and finds a differing ID, it first revalidates and reports the change from the current `.dsh`.

When workspace content is identical and the state ID matches, repeated calls report every piece unchanged without writing. An interrupted first call is continued by calling `refresh` again: content already written and compliant is left alone, missing pieces are created, and agent-submitted compliant changes are written. Every actual write reports whether it was a creation, update, or removal, and whether the state ID was updated.

## Other subplugins register sub-maintenance items with FWK's refresh tool

FWK owns the single model tool `refresh`. The tool owns the call lifecycle, `list`, item selection, writing-rule validation, and the commit path; it does not hard-code every file's writing rules or every sub-maintenance item. Each owner subplugin registers its sub-maintenance items and their writing rules with FWK's `refresh` while mounted, and unloading that subplugin removes the registration. Other subplugins do not register tools of their own and do not depend on a separate refresh plugin.

A registration defines the owner's sub-maintenance items; each item has only what its files require:

- **Sub-maintenance item.** The owner defines the item and the information `list` reports: who defines it, which workspace documents and rules it maintains, and where the agent obtains its writing rules and operation guidance.
- **Owned files.** The workspace-relative paths or path patterns for documents and rules this item maintains or generates. One path has one owner; an overlapping claim is refused when the registration is made.
- **Writing rules.** A short model-visible rule stating what those files must satisfy: what belongs there, how to organize it, when a reason is needed, what details stay in referenced documents, which current workspace facts the content must be derived from, and how to correct violations. Each rule follows the same form as the tool's own: imperative plus reason, pointing to detail instead of repeating it.
- **Rule source and operation information.** The owner supplies where the detailed rules live (referenced workspace documents or tool explanations), the workspace fact sources needed for validation, and the operation guidance the agent gets through `list` and uses when operating the item. The owner defines the rules, the agent submits the content to write, and `refresh` owns writing and state ID updates.

The model sees the short master-command prompt; `list` reports the mounted sub-maintenance items with each item's owner, the documents and rules it maintains, and where to obtain its writing rules and operation guidance. When the agent selects an item and operates it, `refresh` validates under that item owner's writing rules and sources. This guidance belongs to the one `refresh` tool; no subplugin registers another tool.

The result reports per item: owner, target path, outcome, and, for noncompliance, the specific violated rules and correction guidance; on a successful commit it reports the state ID update. A person or agent can tell which owner owns a file, which rules checked it, and what workspace facts it came from.

| Owner | Sub-maintenance item | Documents and rules it maintains | Writing rule and source it defines and registers |
|---|---|---|---|
| FWK | `AGENTS.md` | `AGENTS.md` | FWK defines the whole-document writing rules: brief, organize conventions, layout, and workflow under headings and subheadings, use imperatives with reasons, point to the index without copying detailed rules, and do not invent rules. Source: the workspace's actual conventions, layout, and workflow. |
| FWK | Index | `.dsh/workspace/index.md` | FWK defines the index writing rules: organize workspace documents and rules under headings and subheadings, give each entry a brief description and when to read it, link the owning document without copying its rule text, and list only documents that exist. Source: workspace documents and rules that actually exist under `.dsh/workspace/docs/`, their titles, purposes, headings, and links. |
| Other file owners | Its own items | Workspace documents and rules owned by that subplugin | Its own writing rules, rule detail location, and workspace source. The agent operates the item through `refresh` to submit and maintain workspace documents and rules; owners do not generate body content through callbacks. |

`refresh` reports the mounted sub-maintenance items and their total count through `list`. When the agent selects an item, `refresh` validates each target path and content the agent submits against the owner-registered rules, confirms every target has one mounted owner and stays inside the workspace, compares submitted content with what is on disk, and commits only compliant changed files through its atomic, serialized path while updating the state ID. When validation fails or an owner fails, that item is marked blocked or rule-violating with diagnostics and its existing files stay as they are; other owners still report independently. When an owner subplugin is unloaded, its registration disappears and its existing files are left as they are, never treated as stale and deleted. When no owner is mounted for a file, `refresh` does not claim or write that file.

This registration is specific to what `refresh` needs. It is not a generic capability registry, does not expose model tools, and adds no descriptor table, version negotiation, or TTL ahead of a concrete contributor that needs one.

## What stays small behind the one tool

The writing rules for `AGENTS.md` and the index are FWK built-in owner contributions registered into `refresh`; every further owner follows the same contribution contract. The internal decomposition follows different responsibilities, not the callable surface:

| Internal piece | Responsibility | Model tool |
|---|---|---|
| Sub-maintenance item registry | Collect mounted owners' item definitions for `list` and resolve the item selected by `refresh` parameters | None; used inside `refresh` |
| Guide builder | Validate and commit the whole `AGENTS.md` document and produce violation and correction diagnostics under the FWK writing rules | None; used inside `refresh` |
| Index manager | Validate and commit `.dsh/workspace/index.md` content, render the index from current workspace documents, and validate its links | None; used inside `refresh` |
| State ID manager | Compute the `sha256` of the whole `.dsh`, read, compare, and update `.dsh/fwk-state.json` | None; used inside `refresh` |
| Workspace document store | Read and inspect workspace documents and rules under `.dsh/workspace/docs/`, including topic directories | None; the agent submits through `refresh`, ordinary reads access the documents |
| Generated-content archive | Keep removed FWK-generated content restorable and report removal | None; used only inside `refresh` when it retires generated content |
| Result diagnostics | Report created, updated, unchanged, removed, blocked, and rule-violation outcomes with correction guidance | Returned in the `refresh` result |

Each mechanism exists only for the operation that needs it:

| Mechanism | Concrete need | Not introduced |
|---|---|---|
| Atomic replacement of changed files | `refresh` writes generated or submitted documents and a failure must not leave half a guide or index | Transactions across unrelated workspace files |
| Short per-workspace serialization | Two `refresh` calls on one workspace must not interleave reads and writes into a mixed generated set | Long-lived leases, or locks for ordinary document reads |
| Uniform `sha256` state ID | Use one whole-`.dsh` `sha256` and `.dsh/fwk-state.json` to detect changes or external modification and revalidate from it | Per-document version fields or digest headers |
| Archive before retiring generated content | `refresh` may remove obsolete FWK-generated content that a person may need to restore | Candidate ids, TTLs, a propose/apply workflow, or a generic archive service |

The workspace has only the `.dsh/fwk-state.json` state marker file, recording one uniform `sha256` ID for the whole `.dsh`; ordinary Markdown documents carry no version fields or digest headers themselves. Workspace content remains the source of truth, and the state ID detects whether `.dsh` changed or was modified. There is no capability registry, zone table, cross-domain refresh kernel, shared candidate store, or generic lease service. A future tool that needs one of those mechanisms states its operation and failure first.

## Typical flows

- Discovering items: the agent calls `refresh` with `list` to see the workspace's sub-maintenance items and total count, chooses the item that maintains the target documents or rules, and operates it with `refresh` parameters under its owner's writing rules.
- New workspace: the first `refresh` finds no `AGENTS` guide and no workspace index, so it creates the brief guide, the index from existing workspace documents, and the document area, and writes the state ID in `.dsh/fwk-state.json`. The agent then follows native-injected `AGENTS.md`, opens `.dsh/workspace/index.md`, and reads relevant linked documents.
- Editing or correcting `AGENTS.md` and the index through `refresh`: the agent submits new content; compliant content is written and the state ID is updated, and noncompliant content returns the specific violated rules and correction guidance for resubmission. When the existing `AGENTS.md` does not meet the rules, it likewise returns actionable correction diagnostics and accepts a rewrite.
- Rule added or changed: the agent submits workspace document or rule content through `refresh`, which validates it against the owner-registered writing rules, writes it, and updates the state ID; index entries and the brief guide update as needed. Detailed rule text is never injected into every request.
- Workspace modified externally: the `.dsh` `sha256` differs from the state ID; `refresh` recomputes and revalidates relevant documents, updates the index and state ID, and reports the change.
- Files missing after cleanup or partial setup: the next `refresh` recreates only the missing pieces, leaves matching ones untouched, and updates differing generated output and the state ID.

## Replacement, documentation, and order

The single `refresh` is the complete target tool surface for FWK. Implementation may be reviewed in steps, but no old and new writers stay active for the same generated file once a replacement lands.

1. Review this design and the prompt. Recording it authorizes no implementation.
2. Implement the single `refresh`: the short master-command prompt, the `list` result of sub-maintenance items with total count, owner registration and parameter selection of items, the FWK-defined writing rules for `AGENTS.md` and the index, validation of the whole `AGENTS.md`, index, and workspace documents the agent submits with violated rules and correction guidance, and the uniform `sha256` state ID for the whole `.dsh` with `.dsh/fwk-state.json`. Verify item listing and selection, first creation, rule rejection and corrected retry, accepted rewrite, unchanged no-write behavior, partial recovery, removed generated content, and blocked conflicts in isolated workspaces.
3. Move rules into ordinary workspace documents, let the agent submit them through `refresh`, and have `refresh` validate and maintain the index. `workspace_index` stops writing `AGENTS.md`; `agent-instructions-plus` stops appending `.dsh/rules` to the native baseline; `manage_rules` and `manage_skills` retire when ordinary workspace authoring covers the rules they served. Native skills stay outside this replacement.
4. Retire the old `refresh` retirement meaning and the shared `refresh-core` kernel. Global memory keeps its own tools. Remove FWK storage, formats, and host wiring that no remaining tool uses.
5. After separate approval, try `refresh` on one workspace: call `list` and confirm the sub-maintenance items and total count are reported with their owners and operation information, use `refresh` parameters to select items and create and correct `AGENTS.md`, the index, and workspace documents, submit noncompliant content and confirm specific rules and correction guidance come back, resubmit and confirm the rewrite is accepted, and confirm the guide stays brief, index references remain valid, the state ID detects and updates `.dsh` changes, and rules are never injected. Update package READMEs and generated catalogs with the implementation. Other workspaces and the installed application remain untouched until approval.

## Document set after this rewrite

This document is the single target design for FWK. The older [Knowledge refresh and global memory refresh](knowledge-refresh-and-refresh-global.md), [Generic contribution organizer and read-only doctor diagnostic](contribution-organizer-and-doctor.md), and FWK architecture notes in [Self-developed plugins as installable bundles](uitstalie-plugin-externalization.md) serve only as current-implementation and historical records; where they describe FWK tools, ownership, rule delivery, or mechanics, this document replaces them. The plugin atomic-action audit and review remain historical reports about an earlier code baseline. Implementation records update with code, not in advance.
