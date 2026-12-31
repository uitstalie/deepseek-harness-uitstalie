# Tool-first FWK redesign

English | [中文](fwk-tool-first.zh.md)

Status: master design for the FWK; first slice implemented (refresh master-command shell, validation-only project_overview item, .dsh/state.json entries); remaining design steps not implemented | Corrected 2026-12-31 per user clarifications; first slice implemented 2026-12-31 | Source: the user rejected the earlier FWK design and implementation, dropped those changes, and directed that the whole FWK be redesigned by usage scenario; on 2026-12-31 the user corrected the core conclusions: the agent prefers using the refresh tool to validate these FWK documents, writing rules are defined by each document's owner, AGENTS.md is rewritten under its rules, `sha256` state values are kept per subcommand in `.dsh/state.json`, `refresh` behaves like a CLI master command, and the FWK design is split by subcommand, so `refresh` is a master command and routing shell that provides only `list` and `help` while subplugins define their own parameters, writing rules, validation logic, and item operations. The user then clarified that the design only fixes document collaboration rules and locations: the agent writes `AGENTS.md` and `.dsh/workspace/index.md` itself with ordinary workspace file tools and then runs `refresh project_overview` to validate them, and `project_overview` only validates and never generates, writes, updates, archives, deletes, or modifies documents. This document supersedes earlier FWK target design, including the five-tool and two-tool drafts in this file's history and the FWK target parts of older records. The `refresh project_overview` subcommand is designed in [refresh project_overview subcommand](refresh-project-overview.md) and the state file in [refresh state.json](refresh-state-json.md). The first implementation slice is in `packages/uitstalie/refresh`: the shell provides only list/help/routing, the built-in item validates without writing documents, and `.dsh/state.json` records per-subcommand entries. Other owner items, rule migration, old tool retirement, shared refresh-core/refresh_global removal, and real-workspace trials remain unimplemented.

> Status update (2026-12-31): superseded by [FWK refresh tool design](fwk-refresh-design.md); kept as a historical record only. This document's FWK tool surface and shell design, `list`/`help` contract, `.dsh/state.json` and state entries, and the convention of `refresh` as a master command and maintenance entry are no longer the current design; the new design keeps only read-only validation items and removes the state file and state reads and writes. The replacement read-only `refresh` tool is implemented in source. The body of this document remains unchanged as history.

## Conclusion

FWK exposes exactly one model-facing tool: `refresh`. The design fixes the document collaboration rules and locations: the agent writes FWK-managed documents with ordinary workspace file tools, and `refresh` items validate the documents they cover under each owner's writing rules. Validation results return the specific violated rules and actionable correction guidance so the agent can revise the documents with ordinary file tools and validate again. The built-in `project_overview` item only validates `AGENTS.md` and `.dsh/workspace/index.md` and never generates, writes, updates, archives, deletes, or modifies documents.

`refresh` is a master command and routing shell: the tool prompt is a short master-command rule, and `refresh` itself provides only `list` and `help`. `list` returns the workspace's sub-maintenance items, their total count, each item's owner, and its description; `help` returns a selected item's parameters and description. Subplugins or owners define each item's parameters, writing rules, validation logic, and item operations; `refresh` routes calls to the selected item and returns that item's result without defining item parameters, writing rules, validation logic, or operations itself. FWK registers its built-in `project_overview` item to validate `AGENTS.md` and `.dsh/workspace/index.md`, and other owners register items for the workspace documents and rules they own. The agent calls `list` and `help`, picks the item that validates the target documents or rules, and calls that item with the parameters its owner defines.

Guide, index, workspace documents, rules, topic directories, and diagnostics remain pieces inside FWK with different jobs and formats. Each document's writing rules belong to its owner: FWK defines the writing rules for `AGENTS.md` and `.dsh/workspace/index.md` in its `project_overview` item, while each owner subplugin defines the parameters, writing rules, validation logic, and operations for its own workspace files and registers its sub-maintenance items with `refresh`. The agent does not need to understand these internal divisions first; it can call `list` and `help` to see which sub-maintenance items exist, who defines them, and what parameters they take, write documents with ordinary file tools, and validate them through the owning item.

Rules are workspace content now, not a separate library or injection layer. They live as ordinary workspace documents and are managed through `.dsh/workspace/index.md`. The reference chain is one-way: native-loaded `AGENTS.md` refers to `index.md`, and `index.md` lists and organizes the workspace documents, including rules. Only `AGENTS.md` is automatically loaded; `index.md` is referenced by `AGENTS.md` and is not injected. The agent reads the index and referenced documents with ordinary workspace reads on demand.

## One tool, reconciled per piece

| Tool | Agent situation | What the call does | What the agent gets back |
|---|---|---|---|
| `refresh` | The agent wants to validate `AGENTS.md`, the index, or a workspace document; FWK documents are missing, violate writing rules, or workspace content changed | With `list` or `help`, report the sub-maintenance items, total count, owners, descriptions, and a selected item's parameters; with an item call, route to the selected item, whose own parameters, writing rules, validation logic, and operation validate its covered content, perform its owner-defined operation (the built-in `project_overview` only reads and validates and writes no documents), and update its own state entry only under its validation rules | The item list or help, or the selected item's result with paths, outcomes, diagnostics, correction guidance, and its state entry update |

A `project_overview` call validates both documents as they exist and reports per document: one valid and one missing gives one `valid` outcome and one `missing` diagnostic; a format violation returns rule diagnostics while valid documents stay as written. Validation never repairs or creates files. The caller does not need to decide first whether the workspace is initialized: missing files are reported as validation failures and the agent creates them with ordinary file tools.

`refresh` derives the workspace from the calling agent's registered workspace. Items accept only target paths inside that workspace, never another workspace or an out-of-workspace path. The agent writes new, corrected, or replacement content for a document with ordinary workspace file tools and validates it through the owning item; the agent does not need to decide which storage piece to edit.

The content the agent writes is validated by the owning item under its writing rules. One tool surface thus lets the agent express what to write and lets the tool tell the agent which rule was violated and how to correct it when the document itself does not meet the rules, instead of only reporting that a file differs. A separate `init` tool is not part of this design: the agent creates files with ordinary workspace file tools and calls the item to validate them.

## Sub-maintenance items, `list`, and `help`

`refresh` resembles a CLI master command: the model sees one short command rule, while the work is divided into sub-maintenance items. A sub-maintenance item is a unit defined and registered by a subplugin or owner that owns a set of workspace documents and rules plus their parameters, writing rules, validation logic, and operation; for example FWK's built-in item `project_overview` validates `AGENTS.md` and `.dsh/workspace/index.md` and writes no documents, and other owners' items maintain the workspace documents and rules they own. The sub-maintenance items available in a workspace are the mounted owner registrations for that workspace, not a fixed list hard-coded in FWK.

`list` is a behavior of `refresh`: it returns the current workspace's sub-maintenance items and their total count; for each item it shows the item name, its owner, and its description. `help` is another behavior of `refresh`: it returns a selected item's parameters and description, so the agent knows what parameters the item takes and what the item does. `list` and `help` only read and report; they write no document and do not change any state entry.

To call an item, the agent names that item in a `refresh` tool call and passes parameters the item defines; the item validates its own parameters and content and performs its own operation. `refresh` routes the call to the selected item and returns that item's result; it does not define, normalize, or validate item parameters and adds no operation or field beyond `list`, `help`, and routing. `project_overview` defines no parameters and only validates; calling a sub-item is a `refresh` tool call with parameters (JSON Schema tool parameters), not a `/refresh` host command.

## What FWK has now and what the redesign replaces

The current source still contains the earlier FWK implementation. The redesign covers all of it, including the tools that already ship.

| Area | Current implementation | What the redesign replaces it with |
|---|---|---|
| Always-on guidance | `agent-instructions-plus` appends `.dsh/rules` to the native instruction baseline; `workspace_index` edits a pointer block in `AGENTS.md` | Native `AGENTS.md` loading remains unchanged. FWK adds no rules injection layer and stops appending `.dsh/rules` or any rules block to every request. `AGENTS.md` is a whole document governed by the `project_overview` writing rules; the agent rewrites it with ordinary file tools and validates it through `project_overview`, with no tail-appended guide region; `workspace_index` no longer writes that file. |
| Workspace index and rules | `workspace_index` regenerates project maps from a registry; `manage_rules` and `manage_skills` write separate `.dsh/rules` and `.dsh/skills` stores; `agent-instructions-plus` loads `.dsh/rules` | Rules become ordinary workspace documents under `.dsh/workspace/docs/`, managed as entries of `.dsh/workspace/index.md`. `project_overview` validates index content against its writing rules and format lint without creating or updating the index; the agent writes the index with ordinary file tools and validates it. No registry generates it, no separate rules store or format remains, and rules never enter the instruction baseline. |
| Organizing documents and directories | No model tool for directories; the earlier redesign exposed document and directory CRUD tools and proposed fixed zones | The agent organizes documents and directories with ordinary workspace operations; each owner's item validates against its own writing rules, and the design introduces no separate directory descriptor registry. Topic directories stay real directories. |
| Replacing obsolete guidance | `refresh` retires workspace rules, skills, and terms; `refresh_global` retires global memory; shared `refresh-core` owns candidates, TTL, versions, digests, archive, and audit | The single `refresh` now routes sub-maintenance items: `project_overview` validates `AGENTS.md` and the index and updates only its `state.json` entry when validation passes and covered content differs; it never generates, writes, updates, archives, deletes, or modifies documents. The earlier retirement meaning is retired. Other items define their own operations under their own designs. Global memory keeps its own tools and scope; no shared refresh kernel remains. |
| Diagnostics | `doctor` tool and `/doctor` command read contribution and plugin state | Not part of the FWK model tool surface. The host diagnostic remains as `/doctor`, read-only and carrying no rules; each item returns the validation diagnostics and correction guidance the agent needs in its own result. |

Old package READMEs, generated catalogs, and older design records describe the current implementation truthfully until replacement code lands. This document is the FWK master target design; its subcommand and state documents are the target design for their parts.

## Writing rules are owned by document owners

### FWK built-in project_overview defines the writing rules for AGENTS.md and index.md

FWK defines the writing rules for `AGENTS.md` and `.dsh/workspace/index.md` and registers them with its built-in sub-maintenance item `project_overview`, so `list` shows the item, owner, and description, and `help` shows its parameters and description. The item defines and applies these writing rules and its validation logic; `project_overview` only validates and writes no document, so the agent writes the documents with ordinary file tools and calls it to validate. The item's parameters, validation behavior, formatting lint, content rules, and state entry are designed in [refresh project_overview subcommand](refresh-project-overview.md).

Writing rules for `AGENTS.md`: the whole `AGENTS.md` is a document governed by rules, with no tail-appended guide region; keep it brief and for every session, organize conventions, layout, and workflow under headings and subheadings; state each instruction as an imperative and give the reason where it affects judgment; point to `.dsh/workspace/index.md`, do not copy detailed rules, and do not invent rules; state only conventions, layout, and workflow that actually exist in the current workspace. Formatting rules that can be decided mechanically are hard-checked by the item's lint script, which returns rule and correction diagnostics and fails validation without writing any document; content and organization rules remain the writing rules above. When the existing `AGENTS.md` violates a rule, the item returns the specific violated rule and correction guidance, and the agent rewrites it with ordinary file tools and validates again.

Writing rules for the index: `.dsh/workspace/index.md` is ordinary Markdown organized by headings and subheadings; each entry names the topic briefly, links an existing workspace document or rule, and says when to read it; keep rule text in the linked document instead of copying it; list only documents that actually exist and state plainly when there are none yet; only `AGENTS.md` refers to it, and it is not injected into every request. Mechanically checkable formatting rules are hard-checked by the same lint script; content and organization rules remain these writing rules.

### The tool prompt is a short master-command rule

`refresh`'s description is a short master-command rule for the model. It states what the tool is for, that `list` shows the workspace's sub-maintenance items, total count, owners, and descriptions, that `help` shows an item's parameters and description, and that each item defines and applies its own parameters, writing rules, validation logic, and operation; it points to each item's owner information and referenced documents instead of copying detailed rules into the prompt:

"Use `refresh` to validate this workspace's FWK documents and rules. Call `refresh` with `list` to see the workspace's sub-maintenance items, their total count, owners, and descriptions; call `refresh` with `help` for an item's parameters and description. Write workspace documents with ordinary file tools, then call the owning item to validate them under its owner's rules: valid documents pass, invalid content returns the violated rules and correction guidance without writing any document. `project_overview` only validates `AGENTS.md` and `.dsh/workspace/index.md` and never generates or modifies documents. Do not copy detailed rules into `AGENTS.md` or the index."

`writing_lint` shows the same form of rule at the point of action: "Use `writing_lint` to check a document before publishing it, because published documents must follow the fixed style. Read the referenced style document through the workspace index for the rules it checks."

### Writing rules for other workspace files are defined by their owners

Except for `AGENTS.md` and `.dsh/workspace/index.md`, writing rules for other workspace files, including workspace documents and rules, are defined by their owner subplugins, which define their own items, parameters, writing rules, validation logic, and operations and register the items with `refresh`. Each owner states those files' writing rules, sources, and organization requirements; the item applies them to validate the content the agent writes, and `refresh` routes the call without validating content itself. FWK writing rules for `AGENTS.md` and the index are not generalized to all workspace documents. When detailed rule explanations are needed, the owner leaves the text in referenced workspace documents and the item's help gives only the brief rule and its reason.

### `AGENTS.md` holds the brief always-loaded guide

Native full injection and nearest-file behavior stay unchanged. FWK adds no rules injection layer. `AGENTS.md` is a whole document governed by the `project_overview` writing rules; the agent writes it with ordinary file tools and validates it through `project_overview`, with no tail-appended guide region. When the existing `AGENTS.md` does not meet the rules, the item gives actionable correction diagnostics and accepts the rewrite as valid when the agent resubmits it through the next validation. A compliant guide is brief and for every session: group conventions, layout, and workflow under headings and subheadings; state each instruction as an imperative and add the reason where it helps the agent choose; point to `.dsh/workspace/index.md`, which is not automatically injected and is referenced only by `AGENTS.md`.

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

`.dsh/workspace/index.md` is the management entry for workspace rules and other documents, and only `AGENTS.md` refers to it. It tells the agent what exists, where it lives, and when to open it. It is ordinary Markdown organized by headings and subheadings, not injected into every request. Each entry names the topic briefly, links a workspace document, and says when to read it. Rule text stays in the linked workspace document. The agent writes and corrects it with ordinary file tools and validates it through `project_overview` under the item's writing rules and lint.

```markdown
# Workspace index

## Documentation
### Writing standards
- [Documentation style](docs/writing-style.md): read before editing a published document; lists the required checks and the `writing_lint` rule.
```

### Workspace documents hold the detail, including rules

Workspace rules are ordinary workspace documents; there is no separate rule store or rule format. Full rules, procedures, examples, and check requirements live in dedicated Markdown documents under `.dsh/workspace/docs/`, indexed but kept out of the instruction baseline until opened. Writing rules for each workspace document are defined by the subplugin that owns it and apply through its registered item as validation; the agent writes these documents with ordinary file tools, and FWK does not set one uniform writing format for all workspace documents. A rule that names a tool, such as `writing_lint`, sits beside the explanation of what that tool checks.

## Per-subcommand `sha256` state in `state.json`

FWK keeps one state file per workspace at `.dsh/state.json` with one entry per subcommand, each recording that subcommand's `sha256` over its own coverage. This replaces the single whole-`.dsh` ID formerly stored in `.dsh/fwk-state.json`. The state file is shared storage; each item owns only its own entry, reads, compares, and updates that entry as part of its operation, and never modifies another item's entry. The `refresh` shell does not read, validate, or write state entries; `list` and `help` leave the state file untouched. An item that is unloaded keeps its existing entry untouched, like its existing files.

The location and JSON structure, per-subcommand entries, reading, comparison, and update timing, external-modification detection, and the no-write behavior on unchanged content are defined in [refresh state.json](refresh-state-json.md). The `project_overview` entry covers `AGENTS.md` and the `.dsh/workspace/` subtree; it is updated only when validation passes and the covered content differs from the recorded digest, and validation failure leaves documents and the entry untouched. A malformed state file is an explicit failure, never silently treated as missing or reset.

## How the single `refresh` works

`refresh` is the shell: `list` returns sub-maintenance items, total count, owners, and descriptions; `help` returns a selected item's parameters and description; an item call routes to the item named by the agent, and that item validates its own parameters and content and performs its own operation. The shell returns the item's result and owns no item parameters, writing rules, validation logic, or operations.

- **`project_overview`.** The built-in item only validates `AGENTS.md` and `.dsh/workspace/index.md`: the agent writes both with ordinary file tools and calls it to validate; it reads the current files, runs the mechanical format lint, reports `valid`, `rule-violation`, or `missing`, and never generates, writes, updates, archives, deletes, or modifies documents. Its parameters, validation behavior, content rules, lint diagnostics, state entry update, and assumptions are designed in [refresh project_overview subcommand](refresh-project-overview.md).
- **Other items.** Each other owner defines its item's parameters, writing rules, validation logic, operation, and state entry through its registration; `refresh` routes calls to it and returns its result without applying or owning those rules.
- **State.** Each item reads, compares, and updates only its own entry in `.dsh/state.json`; unchanged calls write nothing, including the state file; `project_overview` updates its entry only when validation passes and coverage digest differs; external changes are detected from the item's own coverage hash as defined in [refresh state.json](refresh-state-json.md).

When workspace content is identical, validation passes, and the item's state entry matches, repeated calls report valid or unchanged outcomes without writing. After a validation failure, the agent fixes the documents with ordinary file tools and calls the item again; passing validation with changed covered content updates only that item's state entry. Every result reports validation outcomes, diagnostics, and whether the item's state entry was updated.

## Other subplugins register sub-maintenance items with FWK's refresh tool

FWK owns the single model tool `refresh`. The shell owns the call lifecycle, `list`, `help`, and routing; it does not hard-code every file's writing rules, every item's parameters or validation logic, or every sub-maintenance item. Each owner subplugin registers its sub-maintenance items while mounted, and unloading that subplugin removes the registration. Other subplugins do not register tools of their own and do not depend on a separate refresh plugin.

A registration defines the owner's sub-maintenance items; each item has only what its files require:

- **Sub-maintenance item.** Item name, owner, and a short description that `list` reports and `help` repeats; the owner defines the item and what it covers.
- **Parameters.** The item's own parameter names, types, and meanings, with its own validation. `refresh` routes with those parameters without adding, normalizing, or validating item fields; `project_overview` defines no parameters.
- **Owned files.** The workspace-relative paths or path patterns for documents and rules this item covers. One path has one owner; an overlapping claim is refused when the registration is made.
- **Writing rules.** A short model-visible rule stating what those files must satisfy: what belongs there, how to organize it, when a reason is needed, what details stay in referenced documents, which current workspace facts the content must be derived from, and how to correct violations. Each rule follows the same form as the tool's own: imperative plus reason, pointing to detail instead of repeating it.
- **Validation logic and operation.** The item's own validation, including deterministic lint with diagnostics where it defines mechanical rules, and its own operation. `project_overview`'s operation is validation only and writes no documents; another owner may define operations that change its covered content under its own design. The item reads, compares, and updates only its own state entry, and a validation-only item updates it only when validation passes and coverage differs.

The model sees the short master-command prompt; `list` reports the mounted sub-maintenance items with owner and description and total count; `help` reports a selected item's parameters and description. When the agent calls an item, the item applies its own parameters, writing rules, validation logic, and operation. This guidance belongs to the one `refresh` tool; no subplugin registers another tool.

The result reports per item what that item defines, including owner, target path, outcome, and, for noncompliance, the specific violated rules and correction guidance; on a successful state update it reports the state entry update. A person or agent can tell which owner owns a file, which rules checked it, and what workspace facts it came from.

| Owner | Sub-maintenance item | Documents and rules it maintains | Item-defined parameters, writing rules, validation, and operation |
|---|---|---|---|
| FWK | `project_overview` | Validates `AGENTS.md` and `.dsh/workspace/index.md` | FWK defines the item's writing rules, mechanical format lint, validation-only operation with no parameters, and the `project_overview` state entry updated only on passing validation with changed coverage; detail is in [refresh project_overview subcommand](refresh-project-overview.md). |
| Other file owners | Its own items | Workspace documents and rules owned by that subplugin | Its own parameters, writing rules, validation logic, operation, and state entry. The agent writes and maintains workspace documents through ordinary workspace operations and validates them through `refresh`; owners do not generate body content through callbacks. |

`refresh` reports the mounted sub-maintenance items and their total count through `list` and reports item parameters and descriptions through `help`. When the agent calls an item, that item validates its own target paths and content, confirms every target has one mounted owner and stays inside the workspace, and applies its own operation; `project_overview` only validates and updates its own state entry when validation passes and coverage differs, writing no document. When validation fails or the item fails, that item returns failure or rule-violating diagnostics and its existing files stay as they are; other items still report independently. When an owner subplugin is unloaded, its registration disappears and its existing files and state entry are left as they are, never treated as stale and deleted. When no owner is mounted for a file, no item claims or writes that file.

This registration is specific to what `refresh` needs. It is not a generic capability registry, does not expose model tools, and adds no descriptor table, version negotiation, or TTL ahead of a concrete contributor that needs one.

## What stays small behind the one tool

The `project_overview` item and its writing rules and lint are built-in owner contributions registered into `refresh`; every further owner follows the same contribution contract. The internal decomposition follows different responsibilities, not the callable surface:

| Internal piece | Responsibility | Model tool |
|---|---|---|
| Sub-maintenance item registry | Collect mounted owners' item definitions for `list` and `help` and resolve the item selected by `refresh` parameters | None; used inside `refresh` |
| Built-in project_overview item | Validate `AGENTS.md` and the index against content writing rules and mechanical format lint, report `valid`, `rule-violation`, or `missing` diagnostics, and update its state entry only on passing validation with changed coverage; detail is in [refresh project_overview subcommand](refresh-project-overview.md) | None; used through `refresh` |
| State file access | Keep per-subcommand entries in `.dsh/state.json`, each item reading, comparing, and updating only its own entry; detail is in [refresh state.json](refresh-state-json.md) | None; used inside each item |
| Workspace document access | Read workspace documents and rules under `.dsh/workspace/docs/`, including topic directories; the agent writes them with ordinary file tools | None; ordinary workspace reads and writes access the documents, items read for validation |
| Result diagnostics | Report validation outcomes, created or updated state entries, and rule-violation diagnostics with correction guidance | Returned in the `refresh` result through the item |

Each mechanism exists only for the operation that needs it:

| Mechanism | Concrete need | Not introduced |
|---|---|---|
| Atomic replacement of the state file | An item updates its own `.dsh/state.json` entry and a failure must not leave a half-written state file | Transactions across unrelated workspace files |
| Short per-workspace serialization | Two `refresh` calls on one workspace must not interleave item reads and operations or state-file updates into a mixed set | Long-lived leases, or locks for ordinary document reads |
| Per-subcommand `sha256` state entries | Use `.dsh/state.json` entries to detect changes or external modification for each item's coverage and revalidate from it | Per-document version fields or digest headers, or one whole-`.dsh` ID shared by every item |

The workspace has only the `.dsh/state.json` state file, holding per-subcommand `sha256` entries over their own coverage; ordinary Markdown documents carry no version fields or digest headers themselves. Workspace content remains the source of truth, and each state entry detects whether its covered content changed or was modified. There is no capability registry, zone table, cross-domain refresh kernel, shared candidate store, or generic lease service. A future tool that needs one of those mechanisms states its operation and failure first.

## Typical flows

- Discovering items: the agent calls `refresh` with `list` to see the workspace's sub-maintenance items, total count, owners, and descriptions, calls `help` for an item's parameters and description, chooses the item that validates the target documents or rules, and calls it with its owner-defined parameters.
- New workspace: the agent creates `AGENTS.md`, `.dsh/workspace/index.md`, and `.dsh/workspace/docs/` as needed with ordinary file tools, then calls `project_overview` to validate them; missing files report `missing` validation failures until written, and a passing validation records the `project_overview` entry in `.dsh/state.json`. The agent then follows native-injected `AGENTS.md`, opens `.dsh/workspace/index.md`, and reads relevant linked documents.
- Editing or correcting `AGENTS.md` and the index: the agent writes the documents with ordinary file tools and calls `project_overview`; the lint script returns mechanical format diagnostics without writing anything, the agent fixes the files and validates again, and a passing validation with changed coverage updates the `project_overview` entry.
- Rule added or changed: the agent writes workspace documents and rules with ordinary file tools and validates them through the owner's item; a passing validation updates the owner item's state entry, and `project_overview` validates updated index entries when asked. Detailed rule text is never injected into every request.
- Workspace modified externally: the affected item's state entry `sha256` differs from its coverage; the item recomputes and revalidates its covered documents, reports the change, and updates its own entry only when its validation passes.
- Files missing after cleanup or partial setup: validation reports the missing targets; the agent creates them with ordinary file tools and validates again; no item recreates missing files automatically.

## Replacement, documentation, and order

The single `refresh` is the complete target tool surface for FWK. Implementation may be reviewed in steps, but no old and new writers stay active for the same generated file once a replacement lands.

1. Review this design and the subcommand and state designs. Recording them authorizes no implementation.
2. Implement the `refresh` master shell: the short master-command prompt, `list` with items, total count, owners, and descriptions, `help` with item parameters and description, owner registration and routing of item calls, result return, and the short per-workspace serialization; the shell defines no item parameters, writing rules, validation logic, or item operations.
3. Implement `project_overview` and `.dsh/state.json` per their documents: the validation-only item with no parameters, content writing rules, the mechanical format lint script, `valid`, `rule-violation`, and `missing` outcomes, diagnostics without any document write, and per-subcommand state entries updated only on passing validation with changed coverage. Verify item listing and help, missing-file failure, lint rejection and rerun after ordinary-file correction, validation pass without document writes, unchanged no-write behavior including the state file, state entry creation and update only on passing validation with changed coverage, malformed state failure, external-modification detection, and isolation between subcommand state entries in isolated workspaces.
4. Move rules into ordinary workspace documents that the agent writes with ordinary file tools, and have `project_overview` validate the index. `workspace_index` stops writing `AGENTS.md`; `agent-instructions-plus` stops appending `.dsh/rules` to the native baseline; `manage_rules` and `manage_skills` retire when ordinary workspace authoring covers the rules they served. Native skills stay outside this replacement.
5. Retire the old `refresh` retirement meaning and the shared `refresh-core` kernel, and retire `.dsh/fwk-state.json` handling in favor of `.dsh/state.json`. Global memory keeps its own tools. Remove FWK storage, formats, and host wiring that no remaining tool uses.
6. After separate approval, try `refresh` on one workspace: call `list` and `help`, write `AGENTS.md` and the index with ordinary file tools and validate them through `project_overview`, submit noncompliant content and confirm lint diagnostics without any document write, correct the files and confirm validation passes, and confirm the guide stays brief, index references remain valid, state entries update only on passing validation with changed coverage, and rules are never injected. Update package READMEs and generated catalogs with the implementation. Other workspaces and the installed application remain untouched until approval.

## Document set after this rewrite

This document is the FWK master design for the tool surface and shell; [refresh project_overview subcommand](refresh-project-overview.md) designs the `project_overview` item, and [refresh state.json](refresh-state-json.md) designs the state file. The older [Knowledge refresh and global memory refresh](knowledge-refresh-and-refresh-global.md), [Generic contribution organizer and read-only doctor diagnostic](contribution-organizer-and-doctor.md), and FWK architecture notes in [Self-developed plugins as installable bundles](uitstalie-plugin-externalization.md) serve only as current-implementation and historical records; where they describe FWK tools, ownership, rule delivery, or mechanics, this document and its subcommand and state documents replace them. The plugin atomic-action audit and review remain historical reports about an earlier code baseline. Implementation records update with code, not in advance.
