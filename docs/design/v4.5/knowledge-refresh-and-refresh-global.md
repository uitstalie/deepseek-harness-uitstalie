# Knowledge refresh and global memory refresh

English | [中文](knowledge-refresh-and-refresh-global.zh.md)

Status: implemented (user approved “先按照这个标准实现” on 2026-12-24) | 2026-12-24; status synced 2026-12-26 | Source: user decision to add refresh and refresh_global to V4.5 FWK. Implemented in source and `origin/cli-desktop` and included in the currently installed Windows build; no decision remains pending.

> Target-design status (2026-12-31): this page records the earlier implemented FWK refresh design and remains current-implementation history until replacement code lands. For FWK's current target design see [FWK refresh tool design](fwk-refresh-design.md); that document supersedes this page's `refresh` tool surface, shared refresh kernel, candidate lifetime, ownership, and retirement contract. The new `refresh` only validates workspace documents, does not perform the retirement described here, and no longer consumes `ctx.workspaceTerms`; that earlier consumption no longer applies. `refresh_global` keeps its independent global-memory scope as described on this page. The new `refresh` validation tool is implemented in source.

## User decisions

- V4.5 FWK adds `refresh` beside the read-only `doctor`; doctor stays a read-only diagnostic and never calls refresh.
- `refresh` cleans only managed content of the caller's own workspace; it is not global memory. Global memory under `$DSH_HOME/memory` uses the separate `refresh_global` tool.
- Cleanup starts with read-only candidates and their evidence. Only an explicit apply of selected candidates writes.
- No timer, startup hook, or turn hook runs cleanup automatically, and no confirmation-card system is added. An explicit apply needs no further human confirmation UI; it is still never automatic.
- Cleanup retires entries from the active set; it never destroys the original text.

## Status and non-goals

This document defines a new V4.5 FWK capability beside the doctor described in [Contribution organizer and read-only doctor diagnostic](contribution-organizer-and-doctor.md). Its status is implemented: terms retire entry by entry, and `refresh_global` has the same caller scope as the existing memory tools (root agents; subagents cannot call it). Both points are settled, with no pending decision. Actual landing points and verification are recorded in “Implementation record” at the end.

The first version adds no UI, slash command, RPC, or confirmation card. Whether a command is added later is a separate decision.

## Managed scope and non-goals

### What refresh may retire

The first version covers only active entries that are continuously used as knowledge and owned by existing domain tools.

| Tool | Managed entry | Stable reference | Observed version and digest | Owning operation |
|---|---|---|---|---|
| `refresh` | Rule file under `.dsh/rules` | `.dsh`-relative rule path returned by scan | store version from `readFile` + content digest of exact file bytes | `deleteRule` with expected version |
| `refresh` | Skill file under `.dsh/skills` | `.dsh`-relative skill path returned by scan | store version from `readFile` + content digest of exact file bytes | `deleteSkill` with expected version |
| `refresh` | Active entry line in `.dsh/projects/terms.md` | term key plus document path | document store version + content digest of document and entry line | new per-entry term retire primitive |
| `refresh_global` | Active entry in `$DSH_HOME/memory/GLOBAL.md` | entry id and topic | document store version + content digest of entry text | new active-entry retire primitive in memory |

Terms retire one entry at a time. `terms.md` stays a valid terminology truth source with its header and other entries intact, and any projection derived from terms is updated by the same domain operation or the retire is refused. In the current implementation `terms.md` is the truth source and the generated `decisions.md`, `state.md`, and `outputs.md` do not derive from terms, so retiring a term rewrites only `terms.md`. Terms are included in the first version, as recorded under resolved design points below.

### Content outside refresh

The following content is never listed, proposed against, or changed by either tool:

- `AGENTS.md`, generated indexes, source code, and ordinary documents.
- Historical `decisions.md`, `outputs.md` receipts, in-progress `state.md` state, and the machine records behind them.
- Session logs and preserved knowledge sources; session events are only read as evidence.
- Archives, including `GLOBAL.archive.md` and refresh's own archive and audit.
- Configuration, credentials, plugin data, and permissions; refresh never renames, moves, merges, or deletes a related file.
- Any target outside the caller's workspace (for `refresh`) or outside active global memory entries (for `refresh_global`), and any raw file path, `..` segment, directory glob, or foreign workspace id. A target must be a stable reference that `scan` returned in the same protocol.

## Division of responsibility

The calling agent performs semantic judgment: it reads the conversation, identifies which knowledge entry a later statement corrected, replaced, or invalidated, and proposes the target, action `retire`, judgment reason, and evidence references. Every candidate reason is labeled agent judgment in the preview, audit, and result.

The code performs mechanical work only: it enumerates and reads managed entries, validates that a referenced session event exists and is an allowed real source, checks the exact excerpt, role, and time order, binds the observed version and digest, keeps pending candidates, serves read-only scan and propose, runs explicit apply with conditional writes, archives, audits, and returns per-item results.

The code never decides truth from keywords, age, or heuristics, never treats a TTL as proof that knowledge is stale, and calls no other model. An assistant message, the model's own earlier answer, a model inference, and another model's summary are not independent evidence.

## Evidence and judgment strength

Evidence is a host-recorded session event referenced by `sessionId`, `seq`, and an exact `excerpt`. The tool resolves the recorded event and reports its time, role, source, and exact excerpt. The excerpt must appear verbatim in the recorded event content; a paraphrase is refused.

### Accepted evidence

| Evidence | What may be retired | Requirement |
|---|---|---|
| A later real user correction or explicit repeal directed at the entry | rules, skills, terms, global memory entries, conventions, and facts | Host-recorded event with `role: 'user'` and real-human source `source.kind: 'user'`; the new rule, skill, memory, or user instruction must exist and be verifiable |
| A successful observation by the owning domain tool | terms and global memory entries declared as observable facts; the observed fact only | Host-recorded successful `tool/result` (`role: 'tool'`, not an error) from the owning domain tool showing that the observed fact no longer holds; never rules, skills, conventions, or user preferences |
| Assistant message, model inference, the old entry's own source, another model summary, or another agent's message | none | Insufficient by itself |

A user-role event produced by injection (goal continuation, cron notice, file-change notice, skill content, or another agent's relay) is not a real user statement for the first row. Only the source recorded by the host decides the rows; the text of an event cannot promote itself into user evidence.

### When retirement is allowed

- Newer knowledge exists: an active newer rule, skill, term, or global memory entry, or an explicit later user instruction, corrects, replaces, or repeals the target; or the target is an observable fact that a later successful observation shows no longer holds. Without that, a candidate is refused.
- Time order: evidence is strictly later than the target's most recent confirmed version. The scan records that effective time from the owning domain: the recorded write time bound to the file version for a rule or skill, the entry's confirmation time for a term, and `createdAt` for a global memory entry. Earlier words never disprove later knowledge, and an entry without a verifiable effective time is refused for evidence-based retirement.
- Self-protection: a rule, skill, or long-lived convention (including a term or global entry declared as a convention or preference) can retire only on a later real user direct decision that explicitly points at that entry. Observing changed results, messages from other agents, or a model's opinion that it is outdated never retires constraints on the agent.

## Tool protocol

### Shared operations

- Both tools expose one tool each (`refresh` and `refresh_global`) with `action` of `scan`, `propose`, or `apply`. There is no delete action.
- `scan` is read-only: it returns managed entries with stable reference, current version and digest, effective time, and availability. It writes nothing, creates no directory, and reports an unmounted service as unavailable and a mounted service whose read failed as failed; neither becomes an empty list.
- `propose` takes a target reference from scan, `action: 'retire'`, the judgment reason, evidence references, a declared category (`fact` or `convention`/`preference`), and optionally a `newKnowledge` reference to a newer active entry. It validates the inputs and returns a server candidate id and an exact preview. It changes no active knowledge and writes no archive or audit.
- `apply` takes only a subset of candidate ids issued to the same user, session, and workspace in this process. It re-verifies each item before writing and then retires item by item without blind retry. A candidate id is single-use; replaying it changes nothing.

### Candidate record and lifetime

- Candidate ids are server-issued opaque ids. Pending candidates live in process memory only, bound to user identity, session id, workspace id, and target reference; if the host cannot supply one of these, propose fails explicitly instead of using a wildcard.
- A candidate expires after a configurable TTL, on process restart, and on plugin unload; an unknown, expired, consumed, or foreign candidate id is refused. TTL bounds candidate lifetime only and never judges knowledge.
- The preview states the target reference, version and digest, exact text leaving the active set, the newer knowledge or user instruction, each evidence item as sessionId, seq, time, role, source, and exact excerpt, the reason marked agent judgment, the archive location, and that the original text is preserved rather than destroyed.

### `refresh`

- `refresh` is owned by FWK. It works only when the caller's current workspace can be resolved and the domain service for the target kind is available: the store atom for rules and skills, the workspace-tools term primitive for terms.
- A scan reports each domain's availability separately so one unavailable domain does not hide the others. Propose and apply on an unavailable domain fail explicitly.
- `refresh` never addresses `$DSH_HOME/memory`; global memory is not one of its domains.

### `refresh_global`

- `refresh_global` is owned by the global memory provider or a shared refresh kernel mounted by it, and is registered while the memory provider is available. FWK neither imports nor depends on the optional memory package; the two tools may share a neutral protocol library while each is registered by its owner.
- `refresh_global` scans only active entries in `GLOBAL.md`. Archived entries and archive files are never targets.
- The evidence rules and candidate lifetime are identical to `refresh`; only the target table and archive differ. Its caller scope is the same as the existing memory tools (root agents; subagents cannot call it), as recorded below.

## Ownership and availability

- `refresh` requires a resolved caller workspace. Without one it fails explicitly; it never falls back to another workspace or the global root.
- `refresh_global` is absent when the memory provider is not composed, and any discovery surface reports it unavailable instead of registering a stub that returns an empty list. When registered, a missing store or a failed read is an explicit coded failure with the original diagnostic.
- Evidence validation needs host session-event reading available to the tool (the optional `sessionQuery` service as exposed today). If that reader is unmounted, propose fails explicitly; if it is mounted and the event read fails, that failure is returned, not treated as a missing or forged event alone.
- `doctor` remains unchanged, read-only, and calls neither refresh tool. Unmounting or failing refresh does not alter doctor results.

## Cleanup semantics and recovery

### Local workspace entries

For a rule, skill, or term, retirement first copies the exact original bytes into a dedicated workspace archive under `.dsh/refresh/archive/<runId>/<candidateId>/`: the whole rule file, the whole skill file, or the whole `terms.md` document plus the exact entry line. The archive write uses `createIfAbsent` and is never overwritten by refresh; a manifest beside the bytes records the target reference, version, digest, reason marked agent judgment, and evidence.

After writing, refresh reads the archive back and compares its digest with the observed digest. Only a matching archive allows the owning domain's conditional retirement: `deleteRule` or `deleteSkill` with the expected version, or the new per-entry term primitive with the expected document version. If any step fails, the original is still in the active set or in the verified archive; the result reports which. Refresh never rolls back or restores automatically.

### Global memory entries

For an active global entry, retirement first appends the selected active entry to the existing `$DSH_HOME/memory/GLOBAL.archive.md` in its existing document format, with a new archive reason `refresh` and details naming runId and candidate id. Existing archive records are never edited or removed, and the archive is never injected.

After the archive is durably written and verified, a new memory primitive conditionally removes the entry from `GLOBAL.md`: it reads the active document version, confirms the entry id, topic, and digest still match, and writes with that expected version. A conflict returns without retrying. The existing `forgetGlobalEntries` retries one stale write and can also delete an archived record by id, so `refresh_global` does not call it; the implementation uses the separate non-retrying active-entry retire primitive recorded below.

If the archive append succeeds and the active removal conflicts or fails, the entry remains active and the archive holds a duplicate record. The result reports `failed` or `stale` with both locations and does not blindly retry the archive.

### Per-item results

| Status | Meaning | Active knowledge changed |
|---|---|---|
| `retired` | archive written and verified, owning domain's conditional retirement succeeded | yes; the entry left the active set |
| `stale` | target version or digest changed, entry already retired, evidence missing or no longer allowed, newer knowledge changed, or time order no longer holds | no |
| `failed` | a read, archive, verification, or domain write failed; the result states whether the archive exists and its location | possibly partial; the completed step is reported |
| `not_attempted` | the candidate was selected but this apply did not start it, because of a run-level refusal or interruption | no |

Each selected candidate gets its own result. One item's failure never relabels another item, and the summary reports counts, not an all-or-nothing claim. If the process fails mid-item, the audit's planned record and archive show the actual last completed step.

### Audit and manual restore

Every apply writes an audit under the workspace at `.dsh/refresh/audit/<runId>/`; `refresh_global` writes its audit under `$DSH_HOME/memory/refresh/audit/<runId>/`. A planned manifest with runId and every selected candidate (target reference, version, digest, reason, evidence references, archive location) is created before the first active mutation, and each item's outcome is recorded as it completes. Each record carries runId, candidate id, target version and digest, reason, evidence references, result status, and restore location.

Refresh never targets its own audit or archive. Manual restore is the only recovery: for a rule or skill, write the archived bytes back with `manage_rules` or `manage_skills`; for a term, re-add the archived line with `workspace_records`; for a global entry, write the archived text again with `memory_write`, which issues a new entry id and creation time. The audit names the archive path, digest, and the restore tool for each item.

## Safety and concurrency

- Every write goes through the owning domain's conditional primitive (`createIfAbsent`, `replaceIfVersion`, `deleteIfExpected`, or equivalent), and apply re-reads the target and evidence first. A changed version or digest, a higher existing version, an unreadable or missing evidence event, a changed newer-knowledge entry, or an invalid time order refuses that item as `stale` and changes nothing.
- Refresh cannot edit or polish text, cannot change permissions, and cannot rename, move, merge, or delete a related file. It has no parameter for an arbitrary path, directory glob, or another workspace.
- A read-only caller session is refused by the domain policy on apply; scan and propose still work read-only.
- Rules, skills, and conventions keep the self-protection rule above; the code rejects a rule or skill candidate whose evidence is anything other than a later real user direct decision aimed at the entry.
- Implementation tests cover concurrent modification between propose and apply, partial failure after archive, forged or expired evidence, cross-workspace and arbitrary-path attempts, and self-rule protection.

## Minimal integration with existing primitives

### Existing primitives reused

- store-atom exposes `ctx.dshStore` with versioned `readFile`, guarded `createFile`/`writeFile`/`writeObserved`, domain `deleteRule`/`deleteSkill` with expected version, and `scanRules`; the rules and skills domain tools already validate namespace content and serialize per root.
- workspace-tools `workspace_records` parses and validates `terms.md` and already writes it conditionally; its `sync` rebuilds the three projections explicitly. The implementation provides `ctx.workspaceTerms` with the conditional per-entry retire primitive recorded below.
- memory `global-memory.ts` owns the `GLOBAL.md` and `GLOBAL.archive.md` formats, budget checks, version-guarded document writes, `appendGlobalArchive`, and `forgetGlobalEntries`.
- session-query exposes `readEvent` for a recorded session event; it is the read path for evidence. No refresh code calls a model.
- Refresh tools register as ordinary tools on their owning plugin row, like `doctor` on the FWK core row and the memory tools on the memory row.

### Primitive gaps addressed by the implementation

These primitives were missing before implementation and are now supplied as recorded below:

1. Read-only listing of managed entries with stable reference, version, digest, effective time, and availability: before implementation, rule listing existed in store-atom, while skills and terms still needed their listing exposed with versions and effective times, and global active entries needed a scan over `GLOBAL.md`.
2. A term-retire primitive in workspace-tools that removes one entry line under expected document version and entry digest, validates the result, keeps the truth source and any derived projection consistent, and is callable as a domain service by FWK.
3. An immutable archive writer and reader under `.dsh/refresh` (create-if-absent bytes and manifest, read-back digest check) and audit record writing under `.dsh/refresh/audit`; at that point no such namespace or helper existed.
4. A non-retrying memory retire primitive for active entries, an archive reason value `refresh` with run and candidate detail, and an audit location under `$DSH_HOME/memory/refresh/audit`.
5. A shared in-memory candidate store and evidence resolver that binds user, session, workspace, target, version, digest, and expiry; at that point no existing primitive provided it.

The implementation supplies all five primitives; their landing points and verification are recorded below.

## Resolved design points

- Terms are included in the first version: current `terms.md` entries retire per entry (decided).
- `refresh_global` caller scope matches the existing memory tools (root agents; subagents cannot call it), with candidates bound to the proposing user, session, and workspace (decided).

## Verification

Implementation verification covers these checks, each backed by a test or gate result:

- Protocol: `scan` and `propose` leave workspace and home byte-identical; `propose` returns a candidate id and exact preview without touching active entries; `apply` rejects candidate ids from another session, user, workspace, or process, and expired or replayed ids; each id takes effect once.
- Evidence: forged sessionId, seq, excerpt, time, role, or source is refused; an injected user-role message is not a real user statement; assistant self-report, model summary, an old source, and another agent's message are insufficient; tool observation retires only a declared observable fact or term, never a rule, skill, convention, or preference; evidence earlier than the target and missing newer knowledge are refused.
- Concurrency and partial failure: a target changed after propose gives `stale` with no write; failed archive leaves the target active; archive success with retire conflict reports partial state and keeps the archive; a crash between steps leaves the manifest and archive readable; a second apply of the same id writes nothing; a read-only session is refused on apply.
- Scope and protection: cross-workspace references, raw paths, `..`, and globs are refused; non-managed content is never listed or changed; refresh cannot touch its own archive or audit; refresh_global never targets `GLOBAL.archive.md`; a rule or skill is never retired on tool observation, another agent's message, or model assertion alone, and a later real user decision to retire it succeeds.
- Availability: an unmounted domain and a mounted domain whose read fails produce different explicit results; FWK without the memory provider registers no `refresh_global` and does not import memory; a missing evidence reader makes `propose` fail explicitly.

## Implementation record

- Shared kernel: `packages/uitstalie/refresh-core` (`@deepseek-ai/dsh-refresh-core`) owns scan projection, in-memory candidates and lifecycle, evidence verification, and immutable archive/audit helpers; it never imports memory.
- Workspace tool: `packages/uitstalie/refresh` (`@deepseek-ai/dsh-refresh`) is mounted by the FWK core bundle's `refresh` row; `store-atom` adds `listRules`/`listSkills` and optional `FileSystem.modifiedAt`; `workspace-tools` provides `ctx.workspaceTerms` for conditional per-entry retirement. Workspace/agent deliveries are marked in dsh-llm and dsh-session-controller as `source.kind: 'workspace-message'`, no longer impersonating genuine human input.
- Global tool: the memory provider registers `refresh_global`, adding `listActiveGlobalEntries`, `appendGlobalArchiveForRefresh` (reason `refresh` plus runId/candidate detail and read-back verification), `retireGlobalEntryConditional` (non-retrying active-entry conditional removal), and audits under `$DSH_HOME/memory/refresh/audit/<runId>/`; existing `forgetGlobalEntries` keeps its behavior and is not called by refresh.
- Archive and audit: workspace `.dsh/refresh/archive/<runId>/<candidateId>/` and `.dsh/refresh/audit/<runId>/`; every write is a conditional create (`createIfAbsent`), archives are read back and content digest verified before retirement, and per-item results are separate from step checkpoints so the last completed step and restore location are reported truthfully.
- Verification: new `packages/uitstalie/refresh/tests/refresh.spec.ts` (10 tests) and `packages/uitstalie/memory/tests/refresh-global.spec.ts` (5 tests) pass; related existing store-atom, memory provider, and workspace-tools message/delivery/governance regression tests pass; `tsc -b tsconfig.host.json` passes; detailed commands and results are in the commit receipt.
