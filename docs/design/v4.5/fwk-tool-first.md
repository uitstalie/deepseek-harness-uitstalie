# Tool-first FWK redesign

English | [中文](fwk-tool-first.zh.md)

Status: complete redesign draft for the whole FWK; awaiting review; no implementation | 2026-12-30 | Source: the user rejected the earlier FWK design and implementation, dropped those changes, and directed that the whole FWK be redesigned around tools: an agent carries rules by operating tools, tool prompts hold the short rule and its reason, detailed rules live in referenced documents, and digests, leases, or versions exist only where a specific tool needs them. This document supersedes the earlier narrow tool-first draft and the FWK target design in the older FWK design records. It changes no code, configuration, package README, or workspace data.

## Conclusion

FWK is a small set of tools an agent calls to find, follow, write, organize, and retire its workspace guidance. The design starts from those operations and stops at the mechanics each one needs. It is not a registry, storage engine, or rule framework with tools attached later.

The complete redesigned surface has five tools. `fwk_guide` maintains the brief guide in `AGENTS.md`; `fwk_index` maintains the map in `.dsh/workspace/index.md`; `fwk_doc` maintains dedicated documents under `.dsh/workspace/docs/`; `fwk_dir` organizes those documents into topic directories; `fwk_retire` archives and retires a dedicated document that newer evidence has replaced. `doctor` remains a read-only diagnostic for tool availability and wiring; it carries no rule and changes nothing.

Rules are workspace content now, not a separate library or injection layer. They live as ordinary workspace documents and are managed through `.dsh/workspace/index.md`. The reference chain is one-way: native-loaded `AGENTS.md` refers to `index.md`, and `index.md` lists and organizes the workspace documents, including rules. Only `AGENTS.md` is automatically loaded; `index.md` is referenced by `AGENTS.md` and is not injected, and the agent opens the referenced documents on demand through `fwk_index` and `fwk_doc`.

## What FWK has now and what the redesign replaces

The current source still contains the earlier FWK implementation. The redesign covers all of it, including the tools that already ship, rather than adding four tools beside them.

| Area | Current implementation | What the redesign replaces it with |
|---|---|---|
| Always-on guidance | `agent-instructions-plus` appends `.dsh/rules` to the native instruction baseline; `workspace_index` edits a pointer block in `AGENTS.md` | Native `AGENTS.md` loading remains unchanged. FWK stops appending `.dsh/rules` or any other rules block to the baseline. `fwk_guide` is the single tool that edits the short FWK guide region in `AGENTS.md`; `workspace_index` no longer writes that file. |
| Workspace map and rules | `workspace_index` regenerates project maps and structure snapshots from a registry; rules live in a separate `.dsh/rules` store | `fwk_index` maintains `.dsh/workspace/index.md`, the management entry for workspace documents and rules. `AGENTS.md` refers to this index; the index is not injected. No registry generates it and no separate rules store remains. |
| Rules inside the workspace | `manage_rules` and `manage_skills` write files under `.dsh/rules` and `.dsh/skills`; `store-atom` validates their formats; `agent-instructions-plus` loads `.dsh/rules` into every request | Rules become ordinary workspace documents under `.dsh/workspace/docs/`, written through `fwk_doc` and managed as entries of `.dsh/workspace/index.md` through `fwk_index`. They stay on disk until an agent opens the referenced document and are never added to the instruction baseline. A convention that belongs to a tool is stated in that tool's prompt. Skills stay with the native skill runtime and are not redesigned as FWK rule storage. |
| Organizing content | No model tool exists for directories; the older redesign proposed a fixed zone registry and generated descriptors | `fwk_dir` creates, lists, renames, and removes topic directories under `.dsh/workspace/docs/`; headings and links in `fwk_index` carry the organization, with no zone table or descriptor registry. |
| Retiring obsolete knowledge | `refresh` for workspace rules, skills, and terms; `refresh_global` for global memory; both share `refresh-core`, in-memory candidates, TTL, versions, digests, archives, and audits | `fwk_retire` handles only FWK-managed dedicated documents, with its own evidence, archive, and restoration contract defined below. Global memory owns its retirement tool and reports its own scope; FWK provides no shared refresh kernel. |
| Diagnostics | `doctor` tool and `/doctor` command read contribution and plugin state through `dafeiyu` and `pluginManager` | `doctor` stays a read-only diagnostic and reports the live FWK tools and the services they actually need. It owns no rule and performs no repair. |
| Host wiring | `dafeiyu` generic contributions, `store-atom`, `system-environment`, `agent-instructions-plus`, UI packages, `refresh-core` | Model-invisible wiring needed by the five tools remains an implementation detail of those tools and their owner plugin. The `agent-instructions-plus` rules source and its `agentContextSources` injection seam are not needed; rules reading uses `fwk_index` and `fwk_doc`. No generic capability registry, document-state mirror, or cross-domain refresh kernel is a prerequisite. |

Old package READMEs, generated catalogs, and the older design records describe the current implementation truthfully until replacement code lands. This document is the target design for the whole FWK; those records are not a second target design.

## Design from the callable operation

Write each capability in this order before writing implementation code:

1. Name the agent's task and the tool call it uses to finish it.
2. Define the observable result and the diagnostics the agent acts on.
3. Write the model-visible tool prompt: when to use the tool, what to do, and the short reason that decides the choice.
4. Add only the persistence and guards that this operation needs.

Infrastructure is added per observed need, never ahead of its consumer.

| Mechanism | Introduce it only when | Not introduced in advance |
|---|---|---|
| Revision token | An existing document is replaced or deleted and another writer may have changed it since it was read | Headers, digests, or sidecar state on every file |
| Short mutual exclusion | One tool call must compare and write the same document without another writer interleaving | A workspace-wide lease service for ordinary edits |
| Atomic replacement | A write could leave a truncated document on failure | Transaction machinery for unrelated files |
| Single-use candidate with expiry | A propose-then-apply tool must bind one preview to the exact target and evidence that authorized it | TTLs or candidate tables for direct edits and reads |
| Archive before removal | A concrete tool removes active content that a person may need to restore | A generic archive layer beside Git history |
| Schema version | A tool persists a machine-readable format that a later version must reinterpret | Version markers on ordinary Markdown |

## Rules travel with the action

### Tool prompts state the short rule and its reason

Each FWK tool description is a work instruction to the model. Use an imperative verb and give the reason when it changes a decision. Point to the relevant index entry or document for detail instead of copying full rules into the prompt.

The `writing_lint` example shows the pattern: "Use `writing_lint` to check a document before publishing it, because published documents must follow the fixed style. Read the referenced style document through the workspace index for the rules it checks." The agent meets the obligation where it acts. FWK writes its own tool prompts in the same form.

### `AGENTS.md` holds the brief always-loaded guide

Native full injection and nearest-file behavior stay unchanged. FWK adds no rules injection layer: it does not append `.dsh/rules`, dedicated documents, or an always-on rules source to the native baseline; `agent-instructions-plus` stops doing so. The FWK contribution to `AGENTS.md` is a short guide for every session: conventions, layout, and workflow grouped under headings and subheadings. It refers to workspace rules and other detail only through `.dsh/workspace/index.md`; the index is not injected and is referenced only by `AGENTS.md`. State each instruction as an imperative and add the reason where it helps the agent choose. Do not copy detailed rules or procedures here. Point to `.dsh/workspace/index.md` so the agent reads the detail that applies.

```markdown
# AGENTS

## Conventions
Run `writing_lint` before publishing a document, because published documents must follow the fixed style. Read the referenced style rule before changing it.

## Layout
Keep detailed rules in their dedicated documents. Find them through `.dsh/workspace/index.md`; this file keeps only what every task needs.

## Workflow
Read `.dsh/workspace/index.md` before changing conventions or running checks, because it identifies the detailed rule and the tool that applies.
```

The wording belongs to each workspace. The example shows the form, not a universal text.

### `index.md` holds the map

`.dsh/workspace/index.md` is the management entry for workspace rules and other documents, and only `AGENTS.md` refers to it. It tells the agent what exists, where it lives, and when to open it. It is ordinary Markdown organized by headings and subheadings, and it is not injected into every request. Each entry names the topic briefly, links a workspace document, and says when to read it. Rule text stays in the linked workspace document, so a change touches one file.

```markdown
# Workspace index

## Documentation
### Writing standards
- [Documentation style](docs/writing-style.md): read before editing a published document; lists the required checks and the `writing_lint` rule.
```

### Dedicated documents hold the detail

Workspace rules are ordinary workspace documents; there is no separate rule store or rule format. Full rules, procedures, examples, and check requirements live in these dedicated Markdown documents, indexed but kept out of the instruction baseline until opened. Organize each with headings and subheadings, state obligations as imperatives, and give the reason when the reader needs it to apply the rule. A rule that names a tool, such as `writing_lint`, sits beside the explanation of what that tool checks so the agent reaches the reason and the action together.

## The complete FWK tool surface

| Tool | Agent operation | Actions | What it owns |
|---|---|---|---|
| `fwk_guide` | Read or rewrite the always-on guide in `AGENTS.md` | `read`, `update` | One FWK guide region in `AGENTS.md`; bytes outside it remain untouched |
| `fwk_index` | Read, validate, or rewrite the map in `.dsh/workspace/index.md` | `read`, `update`, `check` | The workspace index and its reference diagnostics |
| `fwk_doc` | Create, read, update, or delete detailed documents under `.dsh/workspace/docs/` | `list`, `read`, `write`, `delete` | Dedicated workspace documents only |
| `fwk_dir` | Inspect or organize directories under `.dsh/workspace/docs/` | `tree`, `create`, `rename`, `remove` | The document directory tree; no second copy of structure |
| `fwk_retire` | Archive and retire a replaced dedicated document | `scan`, `propose`, `apply` | Retired documents, their archive and audit, and removal of their active index references |

### `fwk_guide`

The prompt opens with the rule it carries: "Read or update the workspace guide in `AGENTS.md`. State conventions, layout, and workflow in short imperative sentences and add the reason when it helps the agent decide; organize the guide with headings and subheadings. Point to `.dsh/workspace/index.md` instead of copying detailed rules here, because every session loads this file and the details belong in referenced documents."

`read` returns the guide text and an opaque revision token. `update` requires the token from the agent's last read or write and replaces only the FWK guide region; text before or after it is preserved byte for byte. Adding the region to an existing `AGENTS.md` leaves the existing body intact. A stale token returns a conflict, the current revision, and no write; the agent reads again and re-applies its change. The tool serializes updates so its compare-and-replace is one step. No custom-block protocol, per-block version header, or mirrored state file is introduced.

### `fwk_index`

The prompt carries the map rule: "Read, check, or update `.dsh/workspace/index.md` so an agent can find the workspace rules and detail it needs. Group references under headings and subheadings; give each entry a short description and when to read it, and link the workspace document that holds the detail. Keep rule text out of the index and in the linked document, because the map must stay short and rules change in one place."

`read` returns the Markdown and its revision token. `update` requires the token and accepts complete index Markdown. It refuses a workspace-relative link whose target is missing, is not a regular file, or escapes the workspace, and reports the offending line and target; the agent fixes the reference or creates the document first. `check` reports those broken references plus managed documents that no entry references, without writing. External URLs are text, not verified workspace references. The index is authored through this tool; no registry rewrites it.

### `fwk_doc`

The prompt carries the detail-document rule: "Create, read, update, or delete workspace documents under `.dsh/workspace/docs/`, including rules. Put the complete rule or procedure here, state obligations as imperatives, and give the reason when it changes a decision; organize the text with headings and subheadings. Register the document in `.dsh/workspace/index.md` with `fwk_index` so another agent can find it, because rules are workspace content managed by the index and the guide only points to that index."

`write` creates a document or replaces an existing one only with its revision token. `delete` requires the token and refuses while `index.md` links the document, listing the referencing entries; the agent removes or updates them first. `list` and `read` return documents and their revisions. Paths are limited to Markdown files under `.dsh/workspace/docs/`. Repository documentation owned by the project stays outside this tool.

### `fwk_dir`

The prompt carries the organization rule: "Inspect or organize directories under `.dsh/workspace/docs/`. Name each directory for the topic it holds so related rules are found together. Remove or update index entries before renaming or removing a referenced directory, because this tool refuses changes that would break a reference."

`tree` shows directories and document counts. `create` adds a directory, `rename` changes its name, and `remove` accepts only an empty directory. `rename` and `remove` refuse a directory that contains a target linked from `index.md` and list affected entries. The tool edits real directories and keeps no duplicate tree, purpose registry, or manifest.

### `fwk_retire`

The prompt carries the retirement rule: "Retire a dedicated workspace document only when a later recorded user decision, or a newer authoritative document, has replaced it. Scan first, propose one target with that evidence and the exact archive preview, then apply the candidate the agent selected; never infer retirement from model preference alone, because a person must be able to review and restore what was active."

`scan` lists active documents under `.dsh/workspace/docs/` with their links, revision, and archive availability, read-only. `propose` takes one target, its current revision, the reason, and evidence references, then returns an opaque single-use candidate bound to the caller's user, session, workspace, target revision, and evidence. The preview shows the exact document leaving active use and where it will be archived. `apply` checks the bound context and revision again, preserves the original bytes in an archive with its metadata, removes index entries that pointed to the retired document, and records the outcome per candidate. A stale revision, foreign candidate, reused candidate, failed archive, or failed reference removal changes no active content.

Only this tool needs candidate expiry, revisions, archive, and audit because only it binds a later apply to an earlier preview and removes content a person may restore. Candidate records live only in the tool process and expire on TTL, restart, or unload; FWK keeps no durable candidate table. Other domains, including global memory, retire through their own tools with their own scope and rules.

### `doctor`: read-only diagnostic, not a rule carrier

`doctor` reports whether the FWK tools are registered and whether the services they require are available, using the live tool list and the owning services instead of a separate claimed-capability table. It suggests no edits and performs none. Its prompt says to call it when a FWK tool is unexpectedly missing or unavailable, because the report identifies the wiring or service that failed. The `/doctor` command may render the same report; it adds no second source of truth.

## Typical flows

- Reading before work: native injection supplies `AGENTS.md`; its workflow leads to `fwk_index read`; the relevant entry links a document, `fwk_doc read` opens it, and the tool prompt supplies the short obligation and reason at action time.
- Adding a rule: `fwk_doc write` creates the detailed document, `fwk_index update` adds a described reference, and `fwk_guide update` changes the always-on guide only when every session needs a new standing instruction. A rule tied to a tool is also stated in that tool's prompt.
- Reorganizing: remove or update affected index entries, then use `fwk_dir rename` for the new topic name. `fwk_doc delete` and `fwk_dir remove` refuse dangling references instead of letting a later agent find a dead link.
- Replacing guidance: write the newer authoritative document, update index references to it, then `fwk_retire scan`, `propose`, and `apply` on the replaced document with the recorded decision as evidence. Archives stay readable for restoration.

## What stays small behind the tools

Each document is its own source of truth. Revision tokens come from the content just read and remain opaque to the model; tests may use any deterministic fingerprint. Ordinary Markdown carries no version field, digest header, or companion state document. The index and guide are readable text edited by the same tool that validates them. Directories are the filesystem itself.

Shared implementation is extracted only when tools show the same concrete need. A Markdown link extractor, revision-checked file replacement helper, and directory scan are plausible helpers. A capability registry, generic zone table, document-state mirror, cross-process lease manager, knowledge-format engine, shared refresh kernel, and generic archive framework are not prerequisites. The retirement tool's candidate record, archive, and audit belong to that tool until another concrete tool independently needs the same contract.

## Replacement, documentation, and order

The five tools are one complete target surface, not a subset with the rest left undefined. Their implementation can land in reviewable steps, but no old and new writers stay active for the same object once a replacement lands.

1. Review this design and its prompt wording. Recording it authorizes no implementation.
2. Implement and verify `fwk_guide` and `fwk_index`; then `fwk_doc` and `fwk_dir`. Existing `workspace_index` stops writing `AGENTS.md` when `fwk_guide` takes over; `agent-instructions-plus` stops appending `.dsh/rules` to the native baseline when the tool path serves those rules; `manage_rules` and `manage_skills` retire only when dedicated documents cover every rule they currently serve. Native skills remain outside this replacement.
3. Implement `fwk_retire` with archive, reference removal, evidence binding, and restoration verified in isolated workspaces; then retire `refresh` and the shared refresh kernel. Global memory keeps its own retirement capability under its owner.
4. Reduce `doctor` to the live read-only report above and move host wiring behind the tools. Remove FWK storage and formats that no remaining tool uses.
5. After separate approval, try the complete tool path on one workspace: move detailed guidance into dedicated documents, build the index, shorten `AGENTS.md` around the guide, retire one replaced document, and confirm an agent can find and apply a rule through the tools alone. Update package READMEs and generated catalogs with the implementation. Other workspaces and the installed application remain untouched until approved.

## Document set after this rewrite

This document is the single target design for FWK. The older [Knowledge refresh and global memory refresh](knowledge-refresh-and-refresh-global.md), [Generic contribution organizer and read-only doctor diagnostic](contribution-organizer-and-doctor.md), and the FWK architecture notes in [Self-developed plugins as installable bundles](uitstalie-plugin-externalization.md) now serve only as current-implementation and historical records; where they describe FWK's target tools, ownership, rule delivery, or mechanics, this document replaces them. The plugin atomic-action audit and review remain historical reports about the earlier code baseline. Implementation records will be updated with code, not in advance.
