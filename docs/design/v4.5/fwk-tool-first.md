# Tool-first FWK redesign

English | [中文](fwk-tool-first.zh.md)

Status: complete redesign draft for the whole FWK; awaiting review; no implementation | Rewritten per user corrections on 2026-12-31 | Source: the user rejected the earlier FWK design and implementation, dropped those changes, and directed that the whole FWK be redesigned by usage scenario; on 2026-12-31 the user corrected the core conclusions: the agent prefers using the refresh tool to operate these FWK documents, writing rules are defined by each document's owner, AGENTS.md is rewritten under its rules, and `sha256` state values are kept per subcommand in `.dsh/state.json`; the user then directed that `refresh` behave like a CLI master command and that the FWK design be split by subcommand, so `refresh` is a master command and routing shell that provides only `list` and `help` while subplugins define their own parameters, writing rules, validation logic, and item operations. This document supersedes earlier FWK target design, including the five-tool and two-tool drafts in this file's history and the FWK target parts of older records. The `refresh project_overview` subcommand is designed in [refresh project_overview subcommand](refresh-project-overview.md) and the state file in [refresh state.json](refresh-state-json.md). It changes no code, configuration, package README, or workspace data.

## Conclusion

FWK exposes exactly one model-facing tool: `refresh`. The agent prefers using `refresh` to operate FWK-managed documents: create, modify, correct, and organize `AGENTS.md`, `.dsh/workspace/index.md`, and indexed workspace documents and rules. Each sub-maintenance item validates the content the agent submits under the writing rules its owner defines; compliant content is written and that item's state entry is updated, and noncompliant content returns the specific violated rules with actionable correction guidance so the agent can revise and submit again. Initialization when required files are missing is a path inside the relevant item, not a second tool.

`refresh` is a master command and routing shell: the tool prompt is a short master-command rule, and `refresh` itself provides only `list` and `help`. `list` returns the workspace's sub-maintenance items, their total count, each item's owner, and its description; `help` returns a selected item's parameters and description. Subplugins or owners define each item's parameters, writing rules, validation logic, and item operations; `refresh` routes calls to the selected item and returns that item's result without defining item parameters, writing rules, validation logic, or operations itself. FWK registers its built-in `project_overview` item for `AGENTS.md` and `.dsh/workspace/index.md`, and other owners register items for the workspace documents and rules they own. The agent calls `list` and `help`, picks the item that maintains the target documents or rules, and operates that item with the parameters its owner defines.

Guide, index, workspace documents, rules, topic directories, archive, and diagnostics remain pieces inside FWK with different jobs and formats. Each document's writing rules belong to its owner: FWK defines the writing rules for `AGENTS.md` and `.dsh/workspace/index.md` in its `project_overview` item, while each owner subplugin defines the parameters, writing rules, validation logic, and operations for its own workspace files and registers its sub-maintenance items with `refresh`. The agent does not need to understand these internal divisions first; it can call `list` and `help` to see which sub-maintenance items exist, who defines them, and what parameters they take, then hand the content to submit or correct to `refresh` and revise according to the item's diagnostics.

Rules are workspace content now, not a separate library or injection layer. They live as ordinary workspace documents and are managed through `.dsh/workspace/index.md`. The reference chain is one-way: native-loaded `AGENTS.md` refers to `index.md`, and `index.md` lists and organizes the workspace documents, including rules. Only `AGENTS.md` is automatically loaded; `index.md` is referenced by `AGENTS.md` and is not injected. The agent reads the index and referenced documents with ordinary workspace reads on demand.

## One tool, reconciled per piece

| Tool | Agent situation | What the call does | What the agent gets back |
|---|---|---|---|
| `refresh` | The agent wants to create or correct `AGENTS.md`, the index, or a workspace document; FWK documents are missing, violate writing rules, or workspace content changed | With `list` or `help`, report the sub-maintenance items, total count, owners, descriptions, and a selected item's parameters; with an item call, route to the selected item, whose own parameters, writing rules, validation logic, and operation validate, create, update, or remove its covered content and update its own state entry | The item list or help, or the selected item's result with paths, outcomes, diagnostics, correction guidance, and its state entry update |

A call to an item handles mixed states for that item's covered documents. A workspace with `AGENTS.md` but no index gets only the index created by `project_overview`; a workspace whose workspace documents changed gets its index updated; when the agent submits noncompliant content, the item refuses that write and returns rule diagnostics while already compliant pieces and untouched files stay unchanged. The caller does not need to decide first whether the workspace is initialized: every item call reads the workspace and its state entry and decides per piece.

`refresh` derives the workspace from the calling agent's registered workspace. Items accept only target paths and content or changes inside that workspace, never another workspace or an out-of-workspace path. The agent submits new, corrected, or replacement content for a document through the item that owns it; the agent does not need to decide which storage piece to edit.

The content the agent submits is validated by the owning item under its writing rules before commit. One tool surface thus lets the agent express what to write and lets the tool tell the agent which rule was violated and how to correct it when the document itself does not meet the rules, instead of only reporting that a file differs. A separate `init` is no longer needed: starting empty and correcting under the rules both sit inside the same item call path.

## Sub-maintenance items, `list`, and `help`

`refresh` resembles a CLI master command: the model sees one short command rule, while the work is divided into sub-maintenance items. A sub-maintenance item is a unit defined and registered by a subplugin or owner that owns a set of workspace documents and rules plus their parameters, writing rules, validation logic, and operation; for example FWK's built-in item `project_overview` maintains `AGENTS.md` and `.dsh/workspace/index.md`, and other owners' items maintain the workspace documents and rules they own. The sub-maintenance items available in a workspace are the mounted owner registrations for that workspace, not a fixed list hard-coded in FWK.

`list` is a behavior of `refresh`: it returns the current workspace's sub-maintenance items and their total count; for each item it shows the item name, its owner, and its description. `help` is another behavior of `refresh`: it returns a selected item's parameters and description, so the agent knows what parameters the item takes and what the item does. `list` and `help` only read and report; they write no document and do not change any state entry.

To operate an item, the agent names that item in a `refresh` tool call and passes parameters the item defines; the item validates its own parameters and content and performs its own operation. `refresh` routes the call to the selected item and returns that item's result; it does not define, normalize, or validate item parameters and adds no operation or field beyond `list`, `help`, and routing. Selecting and operating an item is a `refresh` tool call with parameters (JSON Schema tool parameters), not a `/refresh` host command.

## What FWK has now and what the redesign replaces

The current source still contains the earlier FWK implementation. The redesign covers all of it, including the tools that already ship.

| Area | Current implementation | What the redesign replaces it with |
|---|---|---|
| Always-on guidance | `agent-instructions-plus` appends `.dsh/rules` to the native instruction baseline; `workspace_index` edits a pointer block in `AGENTS.md` | Native `AGENTS.md` loading remains unchanged. FWK adds no rules injection layer and stops appending `.dsh/rules` or any rules block to every request. `AGENTS.md` is a whole document governed by the `project_overview` writing rules and rewritten by the agent through that item, with no tail-appended guide region; `workspace_index` no longer writes that file. |
| Workspace index and rules | `workspace_index` regenerates project maps from a registry; `manage_rules` and `manage_skills` write separate `.dsh/rules` and `.dsh/skills` stores; `agent-instructions-plus` loads `.dsh/rules` | Rules become ordinary workspace documents under `.dsh/workspace/docs/`, managed as entries of `.dsh/workspace/index.md`. `project_overview` validates index content against its writing rules and format lint, and creates or updates it when missing or when the workspace differs. No registry generates it, no separate rules store or format remains, and rules never enter the instruction baseline. |
| Organizing documents and directories | No model tool for directories; the earlier redesign exposed document and directory CRUD tools and proposed fixed zones | Document and directory organization happens through each owner's item submissions or ordinary workspace operations; each item validates against its own writing rules, and the design introduces no separate directory descriptor registry. Topic directories stay real directories. |
| Replacing obsolete guidance | `refresh` retires workspace rules, skills, and terms; `refresh_global` retires global memory; shared `refresh-core` owns candidates, TTL, versions, digests, archive, and audit | The single `refresh` now routes sub-maintenance items: `project_overview` maintains `AGENTS.md`, the index, and its `state.json` entry, and other items maintain their own documents and state entries. The earlier retirement meaning is retired. When generated content has become obsolete because the workspace changed, the owning item removes it through its internal archive. Global memory keeps its own tools and scope; no shared refresh kernel remains. |
| Diagnostics | `doctor` tool and `/doctor` command read contribution and plugin state | Not part of the FWK model tool surface. The host diagnostic remains as `/doctor`, read-only and carrying no rules; each item returns the validation diagnostics and correction guidance the agent needs in its own result. |

Old package READMEs, generated catalogs, and older design records describe the current implementation truthfully until replacement code lands. This document is the FWK master target design; its subcommand and state documents are the target design for their parts.

## Writing rules are owned by document owners

### FWK built-in project_overview defines the writing rules for AGENTS.md and index.md

FWK defines the writing rules for `AGENTS.md` and `.dsh/workspace/index.md` and registers them with its built-in sub-maintenance item `project_overview`, so `list` shows the item, owner, and description, and `help` shows its parameters and description. The item defines and applies these writing rules, its validation logic, and its operation; `refresh` only routes. The item's parameters, initialization and update behavior, formatting lint, content rules, and state entry are designed in [refresh project_overview subcommand](refresh-project-overview.md).

Writing rules for `AGENTS.md`: the whole `AGENTS.md` is a document governed by rules, with no tail-appended guide region; keep it brief and for every session, organize conventions, layout, and workflow under headings and subheadings; state each instruction as an imperative and give the reason where it affects judgment; point to `.dsh/workspace/index.md`, do not copy detailed rules, and do not invent rules; state only conventions, layout, and workflow that actually exist in the current workspace. Formatting rules that can be decided mechanically are hard-checked by the item's lint script, which blocks writes and returns rule and correction diagnostics; content and organization rules remain the writing rules above. When the existing `AGENTS.md` violates a rule, the item returns the specific violated rule and correction guidance and accepts the whole rewritten content the agent submits under the rules.

Writing rules for the index: `.dsh/workspace/index.md` is ordinary Markdown organized by headings and subheadings; each entry names the topic briefly, links an existing workspace document or rule, and says when to read it; keep rule text in the linked document instead of copying it; list only documents that actually exist and state plainly when there are none yet; only `AGENTS.md` refers to it, and it is not injected into every request. Mechanically checkable formatting rules are hard-checked by the same lint script; content and organization rules remain these writing rules.

### The tool prompt is a short master-command rule

`refresh`'s description is a short master-command rule for the model. It states what the tool is for, that `list` shows the workspace's sub-maintenance items, total count, owners, and descriptions, that `help` shows an item's parameters and description, and that each item defines and applies its own parameters, writing rules, validation logic, and operation; it points to each item's owner information and referenced documents instead of copying detailed rules into the prompt:

"Use `refresh` to maintain this workspace's FWK documents and rules. Call `refresh` with `list` to see the workspace's sub-maintenance items, their total count, owners, and descriptions; call `refresh` with `help` for an item's parameters and description. Call an item by its name with the parameters its owner defines: the item applies its own writing rules and validation, writes compliant content, updates its own `.dsh` state entry, and returns diagnostics without writing noncompliant content. Do not copy detailed rules into `AGENTS.md` or the index."

`writing_lint` shows the same form of rule at the point of action: "Use `writing_lint` to check a document before publishing it, because published documents must follow the fixed style. Read the referenced style document through the workspace index for the rules it checks."

### Writing rules for other workspace files are defined by their owners

Except for `AGENTS.md` and `.dsh/workspace/index.md`, writing rules for other workspace files, including workspace documents and rules, are defined by their owner subplugins, which define their own items, parameters, writing rules, validation logic, and operations and register the items with `refresh`. Each owner states those files' writing rules, sources, and organization requirements; the item applies them to validate the content the agent submits, and `refresh` routes the call without validating content itself. FWK writing rules for `AGENTS.md` and the index are not generalized to all workspace documents. When detailed rule explanations are needed, the owner leaves the text in referenced workspace documents and the item's help gives only the brief rule and its reason.

### `AGENTS.md` holds the brief always-loaded guide

Native full injection and nearest-file behavior stay unchanged. FWK adds no rules injection layer. `AGENTS.md` is a whole document governed by the `project_overview` writing rules and rewritten by the agent through that item, with no tail-appended guide region; when the existing `AGENTS.md` does not meet the rules, the item gives actionable correction diagnostics and accepts a rewrite. A compliant guide is brief and for every session: group conventions, layout, and workflow under headings and subheadings; state each instruction as an imperative and add the reason where it helps the agent choose; point to `.dsh/workspace/index.md`, which is not automatically injected and is referenced only by `AGENTS.md`.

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

`.dsh/workspace/index.md` is the management entry for workspace rules and other documents, and only `AGENTS.md` refers to it. It tells the agent what exists, where it lives, and when to open it. It is ordinary Markdown organized by headings and subheadings, not injected into every request. Each entry names the topic briefly, links a workspace document, and says when to read it. Rule text stays in the linked workspace document. The agent submits and corrects it through `project_overview` under the item's writing rules and lint.

```markdown
# Workspace index

## Documentation
### Writing standards
- [Documentation style](docs/writing-style.md): read before editing a published document; lists the required checks and the `writing_lint` rule.
```

### Workspace documents hold the detail, including rules

Workspace rules are ordinary workspace documents; there is no separate rule store or rule format. Full rules, procedures, examples, and check requirements live in dedicated Markdown documents under `.dsh/workspace/docs/`, indexed but kept out of the instruction baseline until opened. Writing rules for each workspace document are defined by the subplugin that owns it and apply through its registered item; FWK does not set one uniform writing format for all workspace documents. A rule that names a tool, such as `writing_lint`, sits beside the explanation of what that tool checks.

## Per-subcommand `sha256` state in `state.json`

FWK keeps one state file per workspace at `.dsh/state.json` with one entry per subcommand, each recording that subcommand's `sha256` over its own coverage. This replaces the single whole-`.dsh` ID formerly stored in `.dsh/fwk-state.json`. The state file is shared storage; each item owns only its own entry, reads, compares, and updates that entry as part of its operation, and never modifies another item's entry. The `refresh` shell does not read, validate, or write state entries; `list` and `help` leave the state file untouched. An item that is unloaded keeps its existing entry untouched, like its existing files.

The location and JSON structure, per-subcommand entries, reading, comparison, and update timing, external-modification detection, and the no-write behavior on unchanged content are defined in [refresh state.json](refresh-state-json.md). The `project_overview` entry covers `AGENTS.md` and the `.dsh/workspace/` subtree, and its computation is defined in the same document. A malformed state file is an explicit failure, never silently treated as missing or reset.

## How the single `refresh` works

`refresh` is the shell: `list` returns sub-maintenance items, total count, owners, and descriptions; `help` returns a selected item's parameters and description; an item call routes to the item named by the agent, and that item validates its own parameters, content, and rules and performs its own operation. The shell returns the item's result and owns no item parameters, writing rules, validation logic, or operations.

- **`project_overview`.** The built-in item maintains `AGENTS.md` and `.dsh/workspace/index.md`: its parameters, initialization and update behavior, content rules, mechanical format lint that blocks failing writes, and state entry update are designed in [refresh project_overview subcommand](refresh-project-overview.md).
- **Other items.** Each other owner defines its item's parameters, writing rules, validation logic, operation, and state entry through its registration; `refresh` routes calls to it and returns its result without applying or owning those rules.
- **State.** Each item reads, compares, and updates only its own entry in `.dsh/state.json`; unchanged calls write nothing, including the state file; external changes are detected from the item's own coverage hash as defined in [refresh state.json](refresh-state-json.md).

When workspace content is identical, the item's state entry matches, and no submitted content differs, repeated calls report every piece unchanged without writing. An interrupted first call is continued by calling the item again: content already written and compliant is left alone, missing pieces are created, and agent-submitted compliant changes are written. Every actual write reports whether it was a creation, update, or removal, and whether the item's state entry was updated.

## Other subplugins register sub-maintenance items with FWK's refresh tool

FWK owns the single model tool `refresh`. The shell owns the call lifecycle, `list`, `help`, and routing; it does not hard-code every file's writing rules, every item's parameters or validation logic, or every sub-maintenance item. Each owner subplugin registers its sub-maintenance items while mounted, and unloading that subplugin removes the registration. Other subplugins do not register tools of their own and do not depend on a separate refresh plugin.

A registration defines the owner's sub-maintenance items; each item has only what its files require:

- **Sub-maintenance item.** Item name, owner, and a short description that `list` reports and `help` repeats; the owner defines the item and what it maintains.
- **Parameters.** The item's own parameter names, types, and meanings, with its own validation. `refresh` routes with those parameters without adding, normalizing, or validating item fields.
- **Owned files.** The workspace-relative paths or path patterns for documents and rules this item maintains or generates. One path has one owner; an overlapping claim is refused when the registration is made.
- **Writing rules.** A short model-visible rule stating what those files must satisfy: what belongs there, how to organize it, when a reason is needed, what details stay in referenced documents, which current workspace facts the content must be derived from, and how to correct violations. Each rule follows the same form as the tool's own: imperative plus reason, pointing to detail instead of repeating it.
- **Validation logic and operation.** The item's own validation, including deterministic lint with diagnostics and blocked writes where it defines mechanical rules, and its own operation that creates, updates, removes, or archives covered content and reads, compares, and updates its own state entry. The owner defines the rules, the agent submits the content, and the item validates and writes.

The model sees the short master-command prompt; `list` reports the mounted sub-maintenance items with owner and description and total count; `help` reports a selected item's parameters and description. When the agent calls an item, the item applies its own parameters, writing rules, validation logic, and operation. This guidance belongs to the one `refresh` tool; no subplugin registers another tool.

The result reports per item what that item defines, including owner, target path, outcome, and, for noncompliance, the specific violated rules and correction guidance; on a successful commit it reports the state entry update. A person or agent can tell which owner owns a file, which rules checked it, and what workspace facts it came from.

| Owner | Sub-maintenance item | Documents and rules it maintains | Item-defined parameters, writing rules, validation, and operation |
|---|---|---|---|
| FWK | `project_overview` | `AGENTS.md` and `.dsh/workspace/index.md` | FWK defines the item's `files` parameter, whole-document and index writing rules, mechanical format lint, initialization and update operation, and the `project_overview` state entry; detail is in [refresh project_overview subcommand](refresh-project-overview.md). |
| Other file owners | Its own items | Workspace documents and rules owned by that subplugin | Its own parameters, writing rules, validation logic, operation, and state entry. The agent operates its item through `refresh` to submit and maintain workspace documents and rules; owners do not generate body content through callbacks. |

`refresh` reports the mounted sub-maintenance items and their total count through `list` and reports item parameters and descriptions through `help`. When the agent calls an item, that item validates its own target paths and content, confirms every target has one mounted owner and stays inside the workspace, compares submitted content with what is on disk, commits only compliant changed files through its own atomic, serialized path, and updates its own state entry. When validation fails or the item fails, that item returns blocked or rule-violating diagnostics and its existing files stay as they are; other items still report independently. When an owner subplugin is unloaded, its registration disappears and its existing files and state entry are left as they are, never treated as stale and deleted. When no owner is mounted for a file, no item claims or writes that file.

This registration is specific to what `refresh` needs. It is not a generic capability registry, does not expose model tools, and adds no descriptor table, version negotiation, or TTL ahead of a concrete contributor that needs one.

## What stays small behind the one tool

The `project_overview` item and its writing rules and lint are built-in owner contributions registered into `refresh`; every further owner follows the same contribution contract. The internal decomposition follows different responsibilities, not the callable surface:

| Internal piece | Responsibility | Model tool |
|---|---|---|
| Sub-maintenance item registry | Collect mounted owners' item definitions for `list` and `help` and resolve the item selected by `refresh` parameters | None; used inside `refresh` |
| Built-in project_overview item | Own the `AGENTS.md` and index parameters, content writing rules, mechanical format lint, initialization and update operation, and its state entry; detail is in [refresh project_overview subcommand](refresh-project-overview.md) | None; used through `refresh` |
| State file access | Keep per-subcommand entries in `.dsh/state.json`, each item reading, comparing, and updating only its own entry; detail is in [refresh state.json](refresh-state-json.md) | None; used inside each item |
| Workspace document store | Read and inspect workspace documents and rules under `.dsh/workspace/docs/`, including topic directories | None; the agent submits through items, ordinary reads access the documents |
| Generated-content archive | Keep removed FWK-generated content restorable and report removal | None; used only inside an item when it retires generated content |
| Result diagnostics | Report created, updated, unchanged, removed, blocked, and rule-violation outcomes with correction guidance | Returned in the `refresh` result through the item |

Each mechanism exists only for the operation that needs it:

| Mechanism | Concrete need | Not introduced |
|---|---|---|
| Atomic replacement of changed files | An item writes its generated or submitted documents and a failure must not leave half a guide or index | Transactions across unrelated workspace files |
| Short per-workspace serialization | Two `refresh` calls on one workspace must not interleave item reads and writes or state-file updates into a mixed set | Long-lived leases, or locks for ordinary document reads |
| Per-subcommand `sha256` state entries | Use `.dsh/state.json` entries to detect changes or external modification for each item's coverage and revalidate from it | Per-document version fields or digest headers, or one whole-`.dsh` ID shared by every item |
| Archive before retiring generated content | An item may remove obsolete FWK-generated content that a person may need to restore | Candidate ids, TTLs, a propose/apply workflow, or a generic archive service |

The workspace has only the `.dsh/state.json` state file, holding per-subcommand `sha256` entries over their own coverage; ordinary Markdown documents carry no version fields or digest headers themselves. Workspace content remains the source of truth, and each state entry detects whether its covered content changed or was modified. There is no capability registry, zone table, cross-domain refresh kernel, shared candidate store, or generic lease service. A future tool that needs one of those mechanisms states its operation and failure first.

## Typical flows

- Discovering items: the agent calls `refresh` with `list` to see the workspace's sub-maintenance items, total count, owners, and descriptions, calls `help` for an item's parameters and description, chooses the item that maintains the target documents or rules, and calls it with its owner-defined parameters.
- New workspace: the first `project_overview` call finds no `AGENTS` guide and no workspace index, so it creates the brief guide, the index from existing workspace documents, and the document area, and writes the `project_overview` entry in `.dsh/state.json`. The agent then follows native-injected `AGENTS.md`, opens `.dsh/workspace/index.md`, and reads relevant linked documents.
- Editing or correcting `AGENTS.md` and the index through `project_overview`: the agent submits new content; the item's lint script blocks mechanical format violations with diagnostics, compliant content is written and the `project_overview` entry is updated, and noncompliant content returns the specific violated rules and correction guidance for resubmission. When the existing `AGENTS.md` does not meet the rules, it likewise returns actionable correction diagnostics and accepts a rewrite.
- Rule added or changed: the agent submits workspace document or rule content through the owner's item, which validates with its own rules, writes it, and updates its own state entry; `project_overview` updates index entries and the brief guide as needed. Detailed rule text is never injected into every request.
- Workspace modified externally: the affected item's state entry `sha256` differs from its coverage; the item recomputes and revalidates its covered documents, reports the change, and updates its own entry.
- Files missing after cleanup or partial setup: the next item call recreates only the missing pieces, leaves matching ones untouched, updates differing generated output, and updates its own state entry.

## Replacement, documentation, and order

The single `refresh` is the complete target tool surface for FWK. Implementation may be reviewed in steps, but no old and new writers stay active for the same generated file once a replacement lands.

1. Review this design and the subcommand and state designs. Recording them authorizes no implementation.
2. Implement the `refresh` master shell: the short master-command prompt, `list` with items, total count, owners, and descriptions, `help` with item parameters and description, owner registration and routing of item calls, result return, and the short per-workspace serialization; the shell defines no item parameters, writing rules, validation logic, or item operations.
3. Implement `project_overview` and `.dsh/state.json` per their documents: item parameters, content writing rules, the mechanical format lint script, initialization and update behavior, per-subcommand state entries, and `project_overview` coverage and computation. Verify item listing and help, first creation, lint rejection and corrected retry, accepted rewrite, unchanged no-write behavior including the state file, partial recovery, removed generated content, blocked conflicts, external-modification detection, and isolation between subcommand state entries in isolated workspaces.
4. Move rules into ordinary workspace documents, let the agent submit them through owner items, and have `project_overview` validate and maintain the index. `workspace_index` stops writing `AGENTS.md`; `agent-instructions-plus` stops appending `.dsh/rules` to the native baseline; `manage_rules` and `manage_skills` retire when ordinary workspace authoring covers the rules they served. Native skills stay outside this replacement.
5. Retire the old `refresh` retirement meaning and the shared `refresh-core` kernel, and retire `.dsh/fwk-state.json` handling in favor of `.dsh/state.json`. Global memory keeps its own tools. Remove FWK storage, formats, and host wiring that no remaining tool uses.
6. After separate approval, try `refresh` on one workspace: call `list` and `help`, use `project_overview` to create and correct `AGENTS.md` and the index, submit noncompliant content and confirm lint diagnostics and blocked writes, resubmit and confirm the rewrite is accepted, and confirm the guide stays brief, index references remain valid, state entries detect and update covered changes, and rules are never injected. Update package READMEs and generated catalogs with the implementation. Other workspaces and the installed application remain untouched until approval.

## Document set after this rewrite

This document is the FWK master design for the tool surface and shell; [refresh project_overview subcommand](refresh-project-overview.md) designs the `project_overview` item, and [refresh state.json](refresh-state-json.md) designs the state file. The older [Knowledge refresh and global memory refresh](knowledge-refresh-and-refresh-global.md), [Generic contribution organizer and read-only doctor diagnostic](contribution-organizer-and-doctor.md), and FWK architecture notes in [Self-developed plugins as installable bundles](uitstalie-plugin-externalization.md) serve only as current-implementation and historical records; where they describe FWK tools, ownership, rule delivery, or mechanics, this document and its subcommand and state documents replace them. The plugin atomic-action audit and review remain historical reports about an earlier code baseline. Implementation records update with code, not in advance.
