# Tool-first FWK redesign

English | [中文](fwk-tool-first.zh.md)

Status: design draft awaiting review; no implementation | 2026-12-30 | Source: the user rejected the earlier FWK design and implementation on 2026-12-30, dropped those changes, and directed a rewrite in which an agent operates through tools, rules travel with those tools, and digests, leases, and versions exist only when a concrete tool needs them. This document replaces the dropped design; it changes no code, configuration, or workspace data.

## Conclusion

FWK starts with what an agent can do. The first design question is which callable tool performs which operation, what it returns, and what its model-visible prompt tells the agent and why. Storage layout, checks, and concurrency rules follow from those answers.

The first surface is four tools: `fwk_guide` maintains the brief always-loaded guide in `AGENTS.md`, `fwk_index` maintains the map in `.dsh/workspace/index.md`, `fwk_doc` maintains the dedicated documents the map points to, and `fwk_dir` organizes those documents by directory. Detailed rules live in the dedicated documents, not in a framework around them.

## Design from the callable operation

Write each capability in this order before writing implementation code:

1. Name the agent's task and the tool call it uses to finish it.
2. Define the observable result and the diagnostics the agent acts on.
3. Write the model-visible tool prompt: when to use the tool, what to do, and the short reason that decides the choice.
4. Add only the persistence and guards that this operation needs.

A rule is carried when the agent meets it at the point of action: a tool prompt states the short obligation and reason, the tool makes the right action easy, and the detailed document behind the prompt holds the full standard. A separate rule store that the agent has to remember to consult does not carry the rule by itself.

Infrastructure is added per observed need; it is not built ahead of its consumer.

| Mechanism | Introduce it only when | Not introduced in advance |
|---|---|---|
| Revision token | An existing document is replaced or deleted and another writer may have changed it since it was read | Headers, digests, or sidecar state on every file |
| Short mutual exclusion | One tool call must compare and write the same document without another writer interleaving | A workspace-wide lease service for ordinary edits |
| Atomic replacement | A write could leave a truncated document on failure | Transaction machinery for independent files |
| Long-lived lease | A concrete tool holds a resource across separate calls or processes, such as a later long-running index build | Leases for reads, validation, or single-call writes |
| Schema version | A tool persists a machine-readable format that a later tool must reinterpret | Version markers on ordinary Markdown |
| Archive or audit | A tool offers undo, retirement, or another operation whose contract requires history | A general archive layer beside Git history |

## Three layers carry rules

### Tool prompts state the rule at the point of use

Each FWK tool description is a short work instruction to the model. Use an imperative verb and the reason that makes the rule matter; state the reason when it changes a decision and omit it when the action is self-evident. Tell the agent which tool or index entry to read for detail instead of pasting the full rule into the prompt.

The existing `writing_lint` pattern shows the form: "Use `writing_lint` to check a document before publishing it, because published documents must follow the fixed style. Read the referenced style document through the workspace index for the rules it checks." That is a usage rule attached to an action. FWK applies the same pattern to its own tools.

### `AGENTS.md` holds the brief always-loaded guide

Keep the native full injection and nearest-file behavior unchanged. The FWK contribution to `AGENTS.md` is a short guide that every session needs: conventions, layout, and workflow in directly usable form, grouped under headings and subheadings. Each instruction is an imperative; add the reason where it helps the agent choose correctly. Do not copy detailed rules or procedures here; let the guide point to `.dsh/workspace/index.md` and let the index point to the dedicated documents.

An illustrative guide for a repository that checks documents follows. Wording belongs to each workspace, not to a fixed universal template.

```markdown
# AGENTS

## Conventions
Run `writing_lint` before publishing a document, because published documents must follow the fixed style. Read the referenced style rule before changing it.

## Layout
Keep detailed rules in their dedicated documents. Find them through `.dsh/workspace/index.md`; this file keeps only what every task needs.

## Workflow
Read `.dsh/workspace/index.md` before changing conventions or running checks, because it identifies the detailed rule and the tool that applies.
```

### `index.md` holds the map

`.dsh/workspace/index.md` tells the agent what detail exists, where it lives, and when to open it. It is ordinary Markdown organized by headings and subheadings; it is not injected into every request. Each entry briefly names the topic, links a workspace-relative document, and says when to read it. The rule text stays in the linked document, so changing a rule changes one file.

```markdown
# Workspace index

## Documentation
### Writing standards
- [Documentation style](docs/writing-style.md): read before editing a published document; lists the required checks and the `writing_lint` rule.
```

### Dedicated documents hold the detail

Full rules, procedures, examples, and check requirements live in dedicated Markdown documents. Organize each document with headings and subheadings, state obligations as imperatives, and give the reason when the reader needs it to apply the rule. A rule that names a tool, such as `writing_lint`, belongs beside the explanation of what that tool checks, so the agent reaches the reason and the action together.

## The first four tools

| Tool | Agent operation | Actions | What it owns |
|---|---|---|---|
| `fwk_guide` | Read or rewrite the always-on brief in `AGENTS.md` | `read`, `update` | One FWK guide region inside `AGENTS.md`; bytes outside it stay untouched |
| `fwk_index` | Read, validate, or rewrite the map in `.dsh/workspace/index.md` | `read`, `update`, `check` | The workspace index file and its reference diagnostics |
| `fwk_doc` | Create, read, update, or delete detailed documents under `.dsh/workspace/docs/` | `list`, `read`, `write`, `delete` | Dedicated workspace documents only |
| `fwk_dir` | Inspect or organize directories under `.dsh/workspace/docs/` | `tree`, `create`, `rename`, `remove` | The document directory tree; it stores no second copy of structure |

### `fwk_guide`

The prompt opens with the rule it carries: "Read or update the workspace guide in `AGENTS.md`. State conventions, layout, and workflow in short imperative sentences and add the reason when it helps the agent decide; organize the guide with headings and subheadings. Point to `.dsh/workspace/index.md` instead of copying detailed rules here, because every session loads this file and the details belong in referenced documents."

`read` returns the guide text and an opaque revision token. `update` requires the token from the agent's last read or write and replaces only the FWK guide region; text before or after that region is preserved byte for byte. Adding the region to an existing `AGENTS.md` leaves the existing body intact. A stale token returns a conflict, the current revision, and no write; the agent reads again and re-applies its change. The tool serializes updates to this guide so its compare-and-replace is one step. It adds no custom-block protocol, per-block version header, or mirrored state file.

### `fwk_index`

The prompt carries the map-writing rule: "Read, check, or update `.dsh/workspace/index.md` so an agent can find the rule it needs. Group references under headings and subheadings; for each entry give a short description and when to read it, and link the dedicated document that holds the detail. Keep rules out of the index and in the linked document, because the map must stay short and rules change in one place."

`read` returns the Markdown and its revision token. `update` requires the token and accepts complete index Markdown. It refuses a workspace-relative link whose target is missing, is not a regular file, or escapes the workspace, and reports the offending line and target; the agent fixes the reference or creates the document first. `check` reports the same broken references plus managed documents that no entry references, without writing. External URLs are text, not verified workspace references. The index is authored through this tool; no registry generates it behind the agent's back.

### `fwk_doc`

The prompt carries the detailed-document rule: "Create, read, update, or delete detailed documents under `.dsh/workspace/docs/`. Put the complete rule or procedure here, state obligations as imperatives, and give the reason when it changes a decision; organize the text with headings and subheadings. Register the document in `.dsh/workspace/index.md` with `fwk_index` so another agent can find it, because the guide and index only point to the detail."

`write` creates a new document or replaces an existing one only with its revision token. `delete` requires the token and refuses while `index.md` links the document, listing the referencing entries; the agent removes or updates those entries first. `list` and `read` return documents and their revisions. Paths are limited to Markdown files under `.dsh/workspace/docs/`; this tool does not rewrite repository documentation that the project owns.

### `fwk_dir`

The prompt carries the organization rule: "Inspect or organize directories under `.dsh/workspace/docs/`. Name each directory for the topic it holds so related rules are found together. Remove or update index entries before renaming or removing a directory they reference, because this tool refuses changes that would break a reference."

`tree` shows the directory structure and document counts. `create` adds a directory, `rename` changes its name, and `remove` accepts only an empty directory. Both `rename` and `remove` refuse a directory that contains a target linked from `index.md` and list the affected entries. The tool edits real directories; it keeps no duplicate tree, purpose registry, or manifest.

## Typical flows

- Reading before work: native injection supplies `AGENTS.md`; its workflow directs the agent to call `fwk_index read`; the relevant entry links the document, and `fwk_doc read` opens it together with the tool prompt that states the short rule and reason.
- Adding a rule: `fwk_doc write` creates the detailed document, `fwk_index update` adds a described reference, and the agent changes `AGENTS.md` through `fwk_guide update` only when every session needs a new standing instruction. A rule tied to a tool is also stated in that tool's prompt.
- Reorganizing: `fwk_dir rename` follows the new topic name only after affected index entries are removed or updated. `fwk_doc delete` and `fwk_dir remove` refuse dangling references instead of letting a later agent discover a dead link.

## Minimal mechanics behind the tools

Each file is its own source of truth. Revision tokens come from the content the tool just read and remain opaque to the model; tests may use any deterministic fingerprint. Ordinary Markdown carries no version field, digest header, or companion document state. The index and guides are human-readable and editable by the same tool that validates them.

Shared implementation is extracted only after the four tools show the same concrete need. A Markdown link extractor, a revision-checked file replace helper, and shared directory scanning are plausible helpers; a capability registry, generic zone table, document state mirror, cross-process lease manager, knowledge format engine, and refresh framework are not prerequisites.

If a later tool needs a heavier guarantee, that tool's design states the operation and failure it prevents first. For example, a long-running code-graph build would justify its own lease and generation retention at that time; it does not justify adding leases to guide, index, or document edits now.

## Scope and sequence

This rewrite covers the tools that maintain workspace guidance and its document directory. It does not redesign code indexing, knowledge formats, retirement, or plugin registration, and it introduces none of their machinery. A future capability enters as a concrete tool with its own prompt, operations, and minimal guarantees.

1. Review this design and the prompt wording. No implementation is authorized by recording it.
2. Implement `fwk_guide` and `fwk_index` with real read, update, validation, revision conflict, and reference diagnostics in isolated workspaces.
3. Implement `fwk_doc` and `fwk_dir`, including refusal of deletes and directory changes that would break an index reference.
4. After separate approval, try the tools on one workspace: move detailed guidance into dedicated documents, build its index, shorten `AGENTS.md` around the guide, and confirm an agent can find and apply a rule through the tool path alone. Other workspaces and the installed application remain untouched until approved.
