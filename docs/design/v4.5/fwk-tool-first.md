# Tool-first FWK redesign

English | [中文](fwk-tool-first.zh.md)

Status: complete redesign draft for the whole FWK; awaiting review; no implementation | 2026-12-30 | Source: the user rejected the earlier FWK design and implementation, dropped those changes, and directed that the whole FWK be redesigned by usage scenario: an agent carries rules by operating tools, tool prompts hold the short rule and its reason, detailed rules live in referenced workspace documents, and mechanics exist only where a specific tool needs them. The latest direction collapses the surface to one tool: `refresh` handles both initialization when required files are missing and refreshed output when the workspace changes. Other subplugins register their prompts and callbacks for the files they own with FWK's refresh tool, showing each file's writing rules and where its content comes from. Splitting guide, index, document, directory, and archive is internal organization, not a model tool surface. This document supersedes earlier FWK target design, including the five-tool and two-tool drafts in this file's history and the FWK target parts of older records. It changes no code, configuration, package README, or workspace data.

## Conclusion

FWK exposes exactly one model-facing tool: `refresh`. It keeps the workspace's FWK guidance in line with the workspace as it is now. When required files are missing, the same call generates only what is missing from the actual workspace. When they exist but the workspace has changed, it regenerates only the FWK-managed output that differs. Initialization is a path inside `refresh`, not a second tool.

Guide, index, workspace documents, rules, topic directories, archive, and diagnostics remain distinct pieces inside FWK because they have different jobs and formats. Each file owner supplies its own writing prompt and callbacks to FWK's refresh tool instead of exposing another tool. The agent does not choose among them or call a file operation; it calls `refresh` when FWK guidance needs to exist or match the workspace.

Rules are workspace content now, not a separate library or injection layer. They live as ordinary workspace documents and are managed through `.dsh/workspace/index.md`. The reference chain is one-way: native-loaded `AGENTS.md` refers to `index.md`, and `index.md` lists and organizes the workspace documents, including rules. Only `AGENTS.md` is automatically loaded; `index.md` is referenced by `AGENTS.md` and is not injected. The agent reads the index and referenced documents with ordinary workspace reads on demand.

## One tool, reconciled per piece

| Tool | Agent situation | What the call does | What the agent gets back |
|---|---|---|---|
| `refresh` | FWK guidance does not exist yet, required pieces are missing, or workspace conventions, layout, workflow, rules, or documents changed | Inspect the current workspace and reconcile each required FWK output: create it if missing, regenerate it if it differs from the workspace, leave it if it already matches | Created, updated, unchanged, removed, and blocked items with paths and diagnostics |

One call handles mixed states. A workspace with `AGENTS.md` but no index gets only the index created; a workspace whose index exists but whose conventions changed gets its generated guide updated. The tool is not initialized or uninitialized in the caller's mind: every call reads the workspace and decides per required piece.

`refresh` derives the workspace from the calling agent's registered workspace. It accepts no raw path, no other workspace, and no caller-supplied replacement text. The model states the need by calling the tool; it does not pass a desired file diff or use FWK as a raw Markdown editor.

The older CRUD shape is not the product surface because it makes the agent decide which storage piece to edit and when. A tool list of guide read, index update, document delete, and directory rename mirrors implementation and turns rule maintenance into file administration. A separate `init` is also unnecessary: starting empty and keeping current are the same operation applied to different current states.

## What FWK has now and what the redesign replaces

The current source still contains the earlier FWK implementation. The redesign covers all of it, including the tools that already ship.

| Area | Current implementation | What the redesign replaces it with |
|---|---|---|
| Always-on guidance | `agent-instructions-plus` appends `.dsh/rules` to the native instruction baseline; `workspace_index` edits a pointer block in `AGENTS.md` | Native `AGENTS.md` loading remains unchanged. FWK adds no rules injection layer and stops appending `.dsh/rules` or any rules block to every request. The single `refresh` tool generates and updates the short FWK guide region in `AGENTS.md`; `workspace_index` no longer writes that file. |
| Workspace index and rules | `workspace_index` regenerates project maps from a registry; `manage_rules` and `manage_skills` write separate `.dsh/rules` and `.dsh/skills` stores; `agent-instructions-plus` loads `.dsh/rules` | Rules become ordinary workspace documents under `.dsh/workspace/docs/`, managed as entries of `.dsh/workspace/index.md`. `refresh` creates a missing index from the current workspace and rebuilds an existing one when it differs. No registry generates it, no separate rules store or format remains, and rules never enter the instruction baseline. |
| Organizing documents and directories | No model tool for directories; the earlier redesign exposed document and directory CRUD tools and proposed fixed zones | Document and directory organization stays inside FWK as the workspace-document store. It has no separate model tool. Authors work with ordinary workspace documents and reads; `refresh` observes their current state when producing the guide and index. Topic directories stay real directories, with no duplicate tree or descriptor registry. |
| Replacing obsolete guidance | `refresh` retires workspace rules, skills, and terms; `refresh_global` retires global memory; shared `refresh-core` owns candidates, TTL, versions, digests, archive, and audit | The single `refresh` now means keeping FWK guidance files in line with the workspace; the earlier retirement meaning is retired. When generated content has become obsolete because the workspace changed, `refresh` archives and removes only that generated content through its internal archive. Global memory keeps its own tools and scope; no shared refresh kernel remains. |
| Diagnostics | `doctor` tool and `/doctor` command read contribution and plugin state | Not part of the FWK model tool surface. A host diagnostic may remain as `/doctor` for wiring failures, read-only and carrying no rules; `refresh` returns the diagnostics the agent needs in its own result. |

Old package READMEs, generated catalogs, and older design records describe the current implementation truthfully until replacement code lands. This document is the sole target design for the whole FWK.

## Rules travel with the action

### The tool prompt states the short rule and its reason

`refresh`'s description is a work instruction to the model. Use an imperative verb and give the reason when it changes a decision. Point to workspace rules and documents through the index instead of copying details into the prompt:

"Call `refresh` to keep this workspace's FWK guidance in line with the workspace as it is now. Call it when the guide or index is missing and when conventions, layout, workflow, rules, or documents change, because agents need a current short guide and one index to find applicable rules. Create only missing FWK files from what the workspace actually contains; regenerate only FWK-managed output that differs. Keep the guide and index brief, use headings and subheadings, and state instructions as imperatives with their reason. Leave detailed rules in referenced workspace documents, do not invent rules, and do not overwrite content outside FWK-managed output."

`writing_lint` shows the same form of rule at the point of action: "Use `writing_lint` to check a document before publishing it, because published documents must follow the fixed style. Read the referenced style document through the workspace index for the rules it checks."

### `AGENTS.md` holds the brief always-loaded guide

Native full injection and nearest-file behavior stay unchanged. FWK adds no rules injection layer. The FWK guide region in `AGENTS.md` is short and for every session: conventions, layout, and workflow grouped under headings and subheadings. State each instruction as an imperative and add the reason where it helps the agent choose. The guide points to `.dsh/workspace/index.md`; the index is not injected and is referenced only by `AGENTS.md`.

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

`.dsh/workspace/index.md` is the management entry for workspace rules and other documents, and only `AGENTS.md` refers to it. It tells the agent what exists, where it lives, and when to open it. It is ordinary Markdown organized by headings and subheadings, not injected into every request. Each entry names the topic briefly, links a workspace document, and says when to read it. Rule text stays in the linked workspace document.

```markdown
# Workspace index

## Documentation
### Writing standards
- [Documentation style](docs/writing-style.md): read before editing a published document; lists the required checks and the `writing_lint` rule.
```

### Workspace documents hold the detail, including rules

Workspace rules are ordinary workspace documents; there is no separate rule store or rule format. Full rules, procedures, examples, and check requirements live in dedicated Markdown documents under `.dsh/workspace/docs/`, indexed but kept out of the instruction baseline until opened. Organize each with headings and subheadings, state obligations as imperatives, and give the reason when the reader needs it to apply the rule. A rule that names a tool, such as `writing_lint`, sits beside the explanation of what that tool checks.

## How the single `refresh` works

Every call reads the workspace as the source of truth and computes the FWK-owned outputs it should have. It then handles each piece from the actual current state.

- **Guide region in `AGENTS.md`.** If `AGENTS.md` or its FWK guide region is absent, `refresh` creates the missing file or region as a short guide drawn from the workspace's actual conventions, layout, and workflow. If a generated guide exists and the workspace has changed, it regenerates that region. Existing bytes outside the region stay untouched. Incompatible existing content that cannot be adopted without overwriting is returned as blocked with the exact path and reason.
- **Workspace index.** If `.dsh/workspace/index.md` is absent, `refresh` creates it from the workspace documents that actually exist, grouped under headings and linked with short descriptions. Create `.dsh/workspace/docs/` when the workspace needs the document area. If the index exists, it regenerates it when documents, rules, links, or descriptions no longer match the workspace. It does not seed invented rules; an index with no documents yet states that plainly.
- **Generated documents.** FWK-generated starter or summary documents are created when needed and regenerated when their source content changes. Author-written workspace documents and rules are inputs, not outputs: `refresh` indexes them and never rewrites or deletes them to match a model preference.
- **Removed generated content.** When FWK-generated content is obsolete because the workspace changed, `refresh` archives the removed generated bytes and reports the removal. It never deletes author-written workspace documents or project-owned documentation.

The same workspace state produces the same output and no writes. Repeating the call reports every piece as unchanged. An interrupted first call is completed by calling `refresh` again: pieces already written and matching are left alone, missing pieces are created, and differing generated output is updated. Every actual write is reported with whether it was a creation or an update.

## Other subplugins register prompts and callbacks with FWK's refresh tool

FWK owns the single model tool `refresh`. The tool owns the call lifecycle, reconciliation, and the commit path; it does not hard-code every file's writing rules or source of content. Each owner subplugin registers one contribution with FWK's refresh tool while mounted, and unloading that subplugin removes the contribution. Other subplugins do not register tools of their own and do not depend on a separate refresh plugin.

A registration has only what its files require:

- **Owned files.** The workspace-relative paths or path patterns for files this owner generates. One path has one owner; an overlapping claim is refused when the contribution registers.
- **Prompt for its files.** A short model-visible instruction stating the writing rules for those files and their source: what belongs there, how to organize it with headings and subheadings, when to use imperative sentences with reasons, what to leave in referenced documents, and which current workspace facts the content must be derived from. Each prompt follows the same form as the tool's own: imperative plus reason, pointing to detail instead of repeating it.
- **Callbacks for its files.** Owner-supplied functions that read its actual source in the workspace and produce the desired state of its owned files. A callback returns each file's target path, desired content or removal, a short source summary that becomes provenance, and any blocked diagnostic. Reading and rendering stay with the owner because it knows its format and source; writing does not.

The prompt shown to the model for `refresh` is composed from the core instruction plus the registered prompts, each identified by its owner. When the agent calls the tool, it sees the writing rules and source for the guide, the index, and every other file that participating subplugins contribute. This guidance is part of the one `refresh` prompt; no subplugin registers another tool.

The result reports provenance per item: owner, target path, outcome, and the source summary the callback derived it from. A person or agent can tell which subplugin owns a file, what rules it was written under, and what workspace facts it came from.

| Owner subplugin | Files it owns | Writing rule and source it registers |
|---|---|---|
| Guide owner | The FWK guide region in `AGENTS.md` | Write brief conventions, layout, and workflow under headings and subheadings using imperatives with reasons; point to the workspace index and do not copy detailed rules. Source: the workspace's actual conventions, layout, workflow, and existing project instruction content around the managed region. |
| Index owner | `.dsh/workspace/index.md` | Organize workspace documents and rules under headings and subheadings; give each entry a short description and when to read it, and link the owning document instead of copying its rule text. Source: the workspace documents and rules that actually exist under `.dsh/workspace/docs/`, their titles, purposes, headings, and links. |
| Any further file owner | Generated workspace files belonging to that subplugin | Its own writing rules and its own workspace source. Author-written rules and project documentation stay inputs owned by their authors; they are not outputs that `refresh` rewrites. |

The refresh tool passes a read-only workspace context to each callback and collects its result. Callbacks do not write files directly: the refresh tool validates that every target has one mounted owner and stays inside the workspace, compares the desired bytes with what is on disk, and commits only changed generated files through its atomic, serialized path. A callback that fails marks its owner's items blocked or failed and leaves that owner's existing files untouched; other owners still report independently. When an owner subplugin is unloaded, its contribution disappears and its existing files are left as they are, never treated as stale and deleted. When no owner is mounted for a file, `refresh` does not claim or regenerate that file.

This registration is specific to what `refresh` needs. It is not a generic capability registry, does not expose model tools, and adds no descriptor table, version negotiation, or TTL ahead of a concrete contributor that needs one.

## What stays small behind the one tool

The guide owner and the index owner are built-in subplugins registering into `refresh`; every further owner follows the same contribution contract. The internal decomposition follows different responsibilities, not the callable surface:

| Internal piece | Responsibility | Model tool |
|---|---|---|
| Guide builder | Render, locate, and update the short FWK guide region in `AGENTS.md`, preserving bytes outside it | None; used inside `refresh` |
| Index manager | Render the workspace index from current workspace documents and validate its links | None; used inside `refresh` |
| Workspace document store | Read and inspect workspace documents and rules under `.dsh/workspace/docs/`, including topic directories | None; ordinary workspace authoring and reads access the documents, `refresh` observes them |
| Generated-content archive | Keep removed FWK-generated content restorable and report removal | None; used only inside `refresh` when it retires generated content |
| Result diagnostics | Report created, updated, unchanged, removed, and blocked outcomes | Returned in the `refresh` result |

Each mechanism exists only for the operation that needs it:

| Mechanism | Concrete need | Not introduced |
|---|---|---|
| Atomic replacement of changed files | `refresh` writes generated files and a failure must not leave half a guide or index | Transactions across unrelated workspace files |
| Short per-workspace serialization | Two `refresh` calls on one workspace must not interleave reads and writes into a mixed generated set | Long-lived leases, or locks for ordinary document reads |
| Deterministic rendering and comparison | Repeating `refresh` on unchanged workspace content must write nothing | Exposed revision tokens, digest headers, or a document-state mirror for model CRUD |
| Archive before retiring generated content | `refresh` may remove obsolete FWK-generated content that a person may need to restore | Candidate ids, TTLs, a propose/apply workflow, or a generic archive service |

Ordinary Markdown carries no version field, digest header, or companion state file. The workspace itself and its documents are the source of truth. There is no capability registry, zone table, cross-domain refresh kernel, shared candidate store, or generic lease service. A future tool that needs one of those mechanisms states its operation and failure first.

## Typical flows

- New workspace: the first `refresh` finds no AGENTS guide and no workspace index. It creates the short guide, the index from existing workspace documents, and the document area. The agent then follows native-injected `AGENTS.md`, opens `.dsh/workspace/index.md`, and reads relevant linked documents.
- Rule added or changed: the workspace document is authored in its ordinary location under `.dsh/workspace/docs/`; `refresh` re-reads the workspace, updates the index entry and, only if every-session guidance changed, the short guide. Detailed rule text is never injected into every request.
- Workspace reorganized: directories or documents move, or conventions and tools change. `refresh` updates index links and the brief guide to the current state, removes stale FWK-generated links or content, and reports what changed.
- Files missing after cleanup or partial setup: the next `refresh` recreates only the missing pieces, leaves matching ones untouched, and updates any generated output that differs.

## Replacement, documentation, and order

The single `refresh` is the complete target tool surface for FWK. Implementation may be reviewed in steps, but no old and new writers stay active for the same generated file once a replacement lands.

1. Review this design and the prompt. Recording it authorizes no implementation.
2. Implement the internal guide builder, index manager, deterministic rendering, atomic changed-file writes, and short per-workspace serialization; expose one `refresh` over them. Verify creation, idempotence, partial recovery, regeneration, removed generated content, and blocked conflicts in isolated workspaces.
3. Move rules into ordinary workspace documents and have `refresh` manage them through the index. `workspace_index` stops writing `AGENTS.md`; `agent-instructions-plus` stops appending `.dsh/rules` to the native baseline; `manage_rules` and `manage_skills` retire when ordinary workspace authoring covers the rules they served. Native skills stay outside this replacement.
4. Retire the old `refresh` retirement meaning and the shared `refresh-core` kernel. Global memory keeps its own tools. Remove FWK storage, formats, and host wiring that no remaining tool uses.
5. After separate approval, try `refresh` on one workspace: initialize with it, add and move workspace documents, refresh again, confirm the guide stays brief and index references remain valid, and confirm rules are never injected. Update package READMEs and generated catalogs with the implementation. Other workspaces and the installed application remain untouched until approved.

## Document set after this rewrite

This document is the single target design for FWK. The older [Knowledge refresh and global memory refresh](knowledge-refresh-and-refresh-global.md), [Generic contribution organizer and read-only doctor diagnostic](contribution-organizer-and-doctor.md), and FWK architecture notes in [Self-developed plugins as installable bundles](uitstalie-plugin-externalization.md) serve only as current-implementation and historical records; where they describe FWK tools, ownership, rule delivery, or mechanics, this document replaces them. The plugin atomic-action audit and review remain historical reports about an earlier code baseline. Implementation records update with code, not in advance.
