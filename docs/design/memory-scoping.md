# Memory and workspace information for every session: a static prompt, one toolset, and global memory

English | [中文](memory-scoping.zh.md)

Status: draft for review; Steps 0–4 are implemented. Step 0 (the over-cap archive fix), Step 1 (the read-side workspace toolset), Step 2 (intent cards and task creation), Step 3 (delivery as a tool call and the removal of per-turn memory injection), and Step 4 (global-only memory and migration) are on `cli-desktop`. JIRA is fully retired: only the cloudstore repository on GitHub, its content and history, is kept as data, not connected to any tool or process. The JIRA tools, CLI, skills, panel, local ledger, dispatch history, and superagent tools are all removed, so no turn-end delivery exists. Task-bound cross-workspace return and `task.dispatcherSessionId` are implemented (section 6.5). Workspace requests are a general capability; task creation, intent-card writes, and Session lifecycle writes are open to any agent in the target workspace, while a cross-workspace write still requires the super agent; an intent card is optional — a task may reference one for alignment, and a task without one records its brief directly. The legacy per-workspace memory reader, its cleanup and window modules, and the `memory` settings row remain as compatibility surfaces for the migration; they are not a live write or injection path, and section 12.1 records that. Length: not bound by the 12-page cap; content completeness takes precedence.

## 1. Background and the problem

Unless stated otherwise, the counts below come from a snapshot taken at 17:14 on 2026-11-17 and from that session's event log.

One super agent session accumulated 406 memory entries (40 active, 366 archived) and put 1,312 memory messages (737 KiB) onto its own surface: 812 snapshots, 149 checkpoints carrying 704 entry lines, and 350 write notices. The same session called `memory_write` 352 times and ran 818 memory summary jobs. Five failure modes and one data-loss defect follow from that evidence.

The same mechanisms run in every workspace session, not only the super agent; this session is simply the largest observed case. The change therefore applies to every session, with no opt-out and no per-session exception.

### 1.1 The same conclusion is written more than once

39 of the 352 explicit writes were written again verbatim by the automatic summary job in the same turn. Another duplicate pair is split by language: the turn 824 conclusion exists once in Chinese and once in English, and the archived turn 666 `is_default` conclusion exists once in Chinese and once in English.

The cleanup pass cannot catch these. Deduplication runs only within one turn, one session, and one kind, and it recognizes only commit hashes or a single file path (`cleanup.ts:196-227`, `cleanup.ts:301-310`); identical text is explicitly excluded (`cleanup.ts:302`). Of 366 archived entries, 9 were removed as duplicates, all of them `open` or `files`, none a `decision`.

### 1.2 Superseded conclusions coexist with their replacements

`supersedes` applies only to `open` and `files` (`cleanup.ts:169`) and only within one session (`cleanup.ts:175`). In 352 calls it was used once and archived nothing. Decisions, the entries that matter most, never participate.

The visible result is contradiction: an old claim that the automation could not read images stayed active next to the correction that a local `read_image` call did read a PNG; an old production-chain constraint stayed active next to the finding that it had been wrongly generalized. Capacity pressure does not repair this. 356 of 366 archive removals were byte-budget removals, which delete by age, not by contradiction.

### 1.3 Facts from other workspaces are mixed in

A session whose workspace is `D:\dqc\superAgent` recorded conclusions that belong to `D:\dqc\analyze` and `D:\dqc\system_img`; six duplicate pairs exist across those workspace memories. An entry carries only `kind`, `text`, `turn`, and `tags` (`memory-file.ts:236-249`), while the writer's working directory is recorded per session (`memory-file.ts:2552`) and the subject workspace is not recorded at all.

### 1.4 Dispatch and session state is stored as memory

Between 50 and 60 entries are dispatch or session status: "dispatched to session X", "waiting for a receipt", "session aborted", "third task deferred". The dispatch ledger already held this state; the memory copy added a second, stale source.

### 1.5 Per-turn injection is the largest cost

Every summary pass appended a snapshot, and every explicit write appended an update notice. The result is 812 snapshots (216 KiB), 350 "Memory updated" notices, and 149 checkpoints containing 704 entry lines (240 KiB). None of this is a bounded, queryable view; it is an append-only stream that grows for the life of the session, and the model reads it as context. It is the main reason the session's surface grows without bound, and it must be removed rather than tuned.

### 1.6 The data-loss defect: over-cap entries were dropped without an archive record

`pruneSessionEntries` (`memory-file.ts:2857-2928`) enforces the 40-entry-per-session cap by dropping whole oldest sections and exact-text duplicates. At the time of the incident it returned counts, not archive records; `retainDocument` (`memory-file.ts:2591`) discarded those counts; the write paths archived only byte-budget and cleanup removals (`memory-file.ts:1358-1374`). A dropped entry therefore left no trace. Step 0 (the over-cap archive fix) fixed this: every over-cap and exact-duplicate removal now produces an archive record with an `over-cap` or `duplicate` reason, written before the active file on every write path.

One instance, observed directly in the live workspace file:

- At 16:04 the active block still held turns 816–817, including the decisions that memory entries must carry workspace, source session, and source turn, and that entries whose workspace cannot be determined are marked unassigned and not injected.
- At 17:13 those entries were gone from `MEMORY.md`. `MEMORY.archive.md` had no copy: searching the active and archived files for `workspace_id` returned zero hits, and the archive file's modification time was still 15:37. The frontmatter turn records for turns 810–817 were gone as well.

This was not retention pressure with a record. It was silent loss of the most recent design decisions, which is why the fix must not wait for the rest of this design.

## 2. Goals and non-goals

### 2.1 Goals

1. Reduce the prompt, for every session, to one static list of workspace names, ids, and directories. No memory snapshot, no session index, and no dispatch state is injected, and no per-turn memory message is appended.
2. Put workspace information and delivery behind one toolset: sessions and progress, dispatch tasks and receipts, messages and acknowledgements, and artifact references, each with a query scope enforced by the tool. Delivery is an explicit tool call, not an implicit side effect of ending a turn.
3. Shrink memory to `global` only: cross-workspace facts and conventions. Dispatch state and business facts never enter memory, and the existing silent-drop defect is fixed first.

### 2.2 Non-goals

- No kanban or card UI in this change; both stay unscheduled.
- No memory card stream and no event-log store for memory.
- No per-workspace business memory, no workspace memory fields, and no workspace topic library.
- No migration of business or dispatch facts into memory; those facts stay in their tools and stores.
- No redesign of the session or memory tool contracts beyond adding the workspace toolset and moving delivery.
- No global configuration changes.
- No snapshot or prompt-cache optimization beyond removing the per-turn injection.
- No per-session exception or feature flag that restores snapshots, update notices, or checkpoints for one session type.
- No JIRA compatibility layer: JIRA is fully retired and has no replacement tool face; neither `jiraKey` nor ledger compatibility is kept.
- No re-arrangement of the personality or `.dsh` store tools; that is a separate design item (section 2.3).

### 2.3 Related designs (out of scope for this document)

- Re-arranging the `personality` and `dsh` tools is an independent design item; this document only states the dependencies and the conflict points.
- JIRA is retired in one step: model tools, skills, panel, CLI, local ledger, dispatch history, and superagent tools are all removed, with no compatibility layer. Only the cloudstore repository on GitHub, its content and history, is kept as data; it is not connected to any tool or process, is not a design capability, and needs no credentials or remote-access instructions.
- Cross-document conclusions (the tool-surface design owns the detail):
  - personality storage: no merge; the profile and writing rules stay separate, and the merged `personality_apply` is their single model-facing writer;
- `.dsh` tools: `manage_rules`, `manage_skills`, and `workspace_index` (default enabled) are the validated entries; artifacts reference the store rather than replace it;
  - JIRA: only the cloud data repository is kept (data as-is, not connected); everything else is removed. The local ledger and dispatch history are deleted and no tool reads them.
  - Intent cards: workspace records owned by the workspace toolset; one card per workspace, and a cross-workspace request is split into one card per workspace. They are not memory and not a host-global store.
- This document does not modify the contracts of those two tool groups.

## 3. Key decisions

### 3.3 Memory is `global` only

Memory keeps cross-workspace facts and conventions: shared server addresses, the harness default model, shared rules, and cross-workspace user preferences. Dispatch state and business facts are rejected at write time.

Why: after decisions 3.1 and 3.2, memory's only remaining unique value is a fact that applies everywhere and has no better owner.

Cost: no automatic recall of business conclusions; the model must query, and the query may be slower than reading an injected entry.

### 3.4 Per-turn memory injection is removed

The memory snapshot, the `memory-state` prompt section, and the "Memory updated" notice are removed for every session, not only the super agent. Transcript compression is kept; it happens only at compaction boundaries and is not a memory message. Compaction triggers at 40% of the context budget by default; the threshold is configurable, and the super agent may use a different preset per agent (default 40%, adjustable).

Why: the 812 snapshots and 350 updates are the flood; tuning their size or frequency only slows it down.

## 4. Data model

### 4.1 Memory: global entries only

One entry has four logical fields — `topic`, `sourceSessionId`, `createdAt`, and `text` — and the file also stores a derived `id` (`gm-` plus the first 12 hex digits of the SHA-256 of `topic`, `createdAt`, and `text`) and the document revision. `topic` comes from a closed allowlist: `global-model`, `global-server`, `global-convention`, `global-account`, `global-tooling`. There is no `workspace_id`, no `dispatch`, no expiry, no `tags`, and no `kind` as a scope key.

- A newer entry with the same topic archives the older one: the older entry moves to `GLOBAL.archive.md` with `archivedAt`, a `reason` (`superseded`, `manual-forget`, or `migration`), and a readable `detail`.
- Stored at `$DSH_HOME/memory/GLOBAL.md` through the `.dsh` store's `global` scope (`ctx.dshStore`); the file is YAML frontmatter (`version`, `updatedAt`, `entries`) and its whole-file limit is 8 KiB.
- An entry is active while it is in `GLOBAL.md` and archived once it is in `GLOBAL.archive.md`; there is no separate state field and no state is workspace-specific.

### 6.7 Memory tools after the split

- `memory_write` accepts only a global fact or convention; it rejects business facts, dispatch state, and persona or style notes, naming the tool that owns the text.
- `memory_search` searches global entries only (`GLOBAL.md`, plus `GLOBAL.archive.md` when `includeArchived` is set); the session-corpus half is removed.
- `memory_forget` forgets global entries by `topic` or `entryId`; the session, turn, and kind filters are removed with the dispatch namespace.
- `memory_resolve` is deleted; there are no open or dispatch entries to resolve.
- The `/memory` command keeps `list`, `stats`, and `forget --topic`/`--id`; summary, pause, prune, and session-editing subcommands are removed with the per-workspace summary job.

## 7. Prompt, write, and injection rules

### 7.1 Memory write rules

- The only accepted entry is a `global` fact or convention. `memory_write` takes `topic` and `text`; `topic` must be in the allowlist. The caller's session id is recorded as `sourceSessionId`; the model does not pass it.
- The body is rejected if it carries an absolute workspace path, a JIRA key, a version or commit, a device or mirror, a dispatch status, an analysis conclusion, or persona/style guidance. The rejection code is `NOT_GLOBAL_MEMORY`, and the message names the owning tool: the workspace tools, `session_event_read`/`read`, or `personality_apply` (`candidates` / `writingRules`).
- There is no `dispatch` namespace and no per-turn automatic memory entry. The per-turn summary job is removed.
- A business, dispatch, or persona write is rejected; the caller is told which tool owns the text.

### 7.2 Prompt and injection rules

- The prompt has one static `workspace-directory` section. It is not rewritten per turn, and it contains no status, no memory, and no tasks.
- The memory snapshot module, the `memory-state` prompt section, the `appendMemoryUpdate` notices, and the cross-session index no longer exist; Step 3 removed them.
- Transcript compression, when the session is compacted, may still replace old turns with a summary. That is a compaction behavior: it does not append a memory message per turn, and it is not injected at session start.
- The rule for asking the user lives in the global personality prompt (`PERSONALITY.md`) and applies to every agent; the workspace toolset does not restrict asking by role.
- The static section's title states that only registered workspaces exist and that a subdirectory is not a workspace.
- Compaction triggers at 40% of the context budget by default; the threshold is configurable, and the super agent may use a different preset per agent (default 40%, adjustable).
- No memory message is appended on a write.

### 7.3 Search and read rules

- `memory_search` searches `GLOBAL.md` and, with `includeArchived: true`, `GLOBAL.archive.md`; session search is `session_search`.
- Archived global entries are returned only when `includeArchived` is set, and they are never injected.

### 7.4 Every session, no exceptions

The prompt change, the removal of per-turn memory messages, and the memory rules apply uniformly: an ordinary workspace session and the super agent get the same static workspace list, the same toolset, and the same global-only memory rules. There is no feature flag that restores snapshots for one session type, because the flood is a property of the mechanism, not of the agent role.

Acceptance measurement for an ordinary session:

- Before: one snapshot per summary pass, one "Memory updated" notice per explicit write, and at most one checkpoint per tier boundary. In the observed super-agent session that produced 812 snapshots, 350 update notices, and 149 checkpoints (704 entry lines), 737 KiB in total.
- After: zero memory-sourced messages per turn in steady state; per-turn memory bytes are 0. The only context is the static workspace list in the prompt and the results of tool calls. Compaction summaries are not memory messages and are measured separately.

## 8. Migration and the stop-the-bleeding fix

### 8.1 Stop-the-bleeding fix: ship first, independent of this design

Step 0 shipped independently of the rest of this design. `pruneSessionEntries` now returns archive records for every over-cap and exact-duplicate removal, with `over-cap` and `duplicate` removal reasons; `retainDocument` collects those records; every write path archives them before writing the active file; and a failed archive keeps the entries instead of dropping them.

Acceptance: lowering the cap to three entries and writing a fourth turn always leaves an archive record for each dropped entry; a failed archive keeps the entry; a stale-version retry never duplicates an archive record.

### 8.2 Migration rules

| Class | Rule | Treatment |
|---|---|---|
| `global` | Cross-workspace fact or convention: shared server address, harness default model, shared rules, cross-workspace preference | Human confirmation required; becomes a global entry |
| `business` | Analysis conclusion, device or mirror, production version or HEAD, code path or commit, test result, report content, workspace configuration | Archived, never injected; the pointer, if any, lives in the task or a workspace record, not in memory |
| `persona` | Persona or writing-style guidance | Archived, never injected; personality and writing rules own it |
| `unclassified` | No source session, no turn, or ownership that cannot be determined | Archived, listed in the report, never injected, no guessing |

The dry-run report lists, per file and entry: the class, the proposed global topic, the reason, the byte count, and the target path. Global candidates are listed separately for a person to confirm. The report's SHA-256 hash is the confirmation token: `--apply <hash>` rescans and refuses unless the hash still matches, so an apply cannot run against files that changed after the report was read. Applying writes a backup of every changed file before the first write, appends the migration archive records before it rewrites an active file, records each handled entry in a journal so a repeated dry run converges, and is reversible with `--rollback <run-id>`. The rewritten active file keeps the version-1 format, so the legacy parser reads it and a code rollback leaves it readable. `packages/uitstalie/memory/scripts/migrate-global-memory.ts` is the human command; the module behind it is `packages/uitstalie/memory/src/migration.ts`.

Every workspace's memory file is migrated with the same rules; an ordinary session is not a special case. Its file gets the same report, backup, archive-first write, and rollback.

A heuristic pass over the current 406 entries suggests about 15 global candidates (most of which review should reject), about 50 dispatch entries, and about 340 business, persona, or unclassified entries. These numbers are for planning; the report is authoritative.

## 9. Milestones

| Step | What | Acceptance |
|---|---|---|
| 0 | Stop-the-bleeding fix to the over-cap path | Cap and archive tests pass; no silent loss; independent release, rollback by reverting the commit |
| 4 | Memory becomes global-only and the old entries are migrated | A business or dispatch write is rejected with a tool hint; the dry-run report is produced; only confirmed global entries remain injected; backups and rollback verified |

Each step is independently shippable and reversible. Step 0 ships first. Steps 1–4 do not depend on the board direction.

Ordering: the read side lands first so the model can query before anything is removed. Task creation and the intent card land next, so a formal task record has a workspace record to validate against. The flood removal and the delivery tool land in the same release, so there is no window where the old injection is gone and the new delivery path is not yet available. The memory migration is last because it rewrites user data and benefits from a stable toolset.

## 10. Risks and open questions

### 10.1 Open items

None. The decisions above are conclusions, and the implementation values are fixed: 40% compaction, the six task types, and the 600-character reply cap.

### 10.2 Later, not this design

- The board UI and its rendering.
- An event-log store for tasks and messages; the toolset can start on the existing stores.
- Archive retention policy and size budget.
- A latency budget for the toolset once the model relies on it for progress.

### 10.3 Risks

- Tool latency and cost: keep the results bounded, and put a short "where to look" map in the prompt.
- Reference invalidation: `publish`/`reference`/`send` shipped, so changed, missing, and denied are reachable and distinct; a citation is immutable at send time, and a new version needs a new citation. `request`/`grant` shipped, so `pending` and `expired` are reachable; a grant is version-scoped, expires after its lifetime, and never reveals a decision the holder did not make. A cross-workspace denial never reveals existence.
- Cross-workspace authorization: an explicit workspace id, registry membership, and a recorded call. A cross-workspace send is allowed by a task binding, by the super agent opening a delivery, or as a reply to a Session that already delivered into the caller's workspace; every cross-workspace delivery is recorded, so the reply right is durable. Pull checks the receiver first, push checks the sender first; no implicit aggregation.
- Losing context compression: a compaction preset that is too aggressive may drop context; make it configurable, test a long session, and keep the previous value as a rollback.
- Confirmation channel: confirm an uncertain scope with the human first (the global personality prompt rule); a confirmation request has a deadline and visible states, and a broken chain marks it `failed` rather than hanging.
- Migration misclassification: the dry run lists every candidate with its class, reason, topic, bytes, and target; apply refuses a stale report hash; backups make a wrong migration reversible and the journal makes a repeated dry run converge. A wrongly archived global fact can be re-added, and a code rollback still parses the rewritten version-1 file.
- Legacy memory shell: the per-workspace `MEMORY.md` reader (`memory-file.ts`), its cleanup, window, and checkpoint modules, and the `memory` settings row remain as compatibility code for old files and the migration. They have no live write or injection path; removing them is deferred until the migration has run on the deployed data.
- Every-session blast radius: a prompt or toolset defect now reaches ordinary sessions too. Step 3 staged shipment as toolset first, then the static prompt and injection removal, and keeps the previous prompt available as a build-time rollback for one release. The zero-injection regression test is the gate: a build that appends one per-turn memory message fails its own suite.
- The return path is implemented in two forms: a task in the caller's workspace with `targetSessionId` the caller and `dispatcherSessionId` the target (so `create` records `task.dispatcherSessionId`), and the recorded dispatch relation every cross-workspace delivery writes. An ordinary agent with neither is still refused.

### 10.4 Confirmed in this round

- Task status: new vocabulary only; old task data is not migrated; a one-time script can do it later.
- Messaging: same-workspace messages are allowed (any agent); a cross-workspace send is allowed by a task binding, the super role, or a recorded delivery from the target (implemented); the sender, any agent, marks urgent and the tool validates the three cases; the prompt teaches the short reply.
- Reply format: conclusion, evidence, next step; at most 6 lines or 600 characters; files as references.
- Task types: analysis and diagnosis, fix, test verification, migration and deployment, design document, other; a closed list changed only by review.
- Artifact access: pull via `request`/`grant`, push via message references; the tool order decides; same-workspace policy may auto-grant; a cross-workspace read needs an explicit grant; denied, pending, expired, missing, and changed are distinct.
- Ask user and approval: confirm an uncertain scope with the human first (the global personality prompt rule), which applies to every agent; request states are visible and nothing hangs silently.
- Workspace list: registered workspaces only; subdirectories are refused with a registration prompt.
- Compaction: kept; triggers at 40% of the context budget by default; configurable; the super agent may use per-agent presets (default 40%, adjustable).
- Turn-end delivery: removed; no fallback; replies are conclusion, evidence, next step, not reports.
- JIRA: fully retired; only the cloudstore data repository on GitHub is kept, as data, not connected to any tool or process, not a design capability, and needing no credentials or remote-access instructions.
- JIRA local data: the local ledger and dispatch history are deleted and irreversible; no tool reads them.
- JIRA skills and super-agent session aliases: removed; no alias names are kept.
- Intent cards: used only when a formal task record is needed and session information exchange and management must be standardized; a simple or clear action needs no separate card. Workspace records, one per workspace; a cross-workspace request is split by the initiator into one card per workspace with the original text verbatim (one `create` call per workspace, because the tool has no multi-workspace parameter); every item is source-annotated; an all-traceable version is active immediately; a version with inferred items is proposed and confirmed once before task creation; an active version is reused without re-confirmation; a correction appends a version and supersedes the previous one.

## 12. Capability inventory: memory and super agent

This section lists what the two surfaces do today, whether the new design keeps each capability, and what replaces it when it does not.

### 12.1 Memory capabilities

| Capability | Today's problem | Still needed? | New home / replacement | Action |
|---|---|---|---|---|
| Write | Records any durable conclusion, including business facts | Only global facts and conventions | `memory_write` for global only | Implemented: only the five global topics; business, dispatch, and persona text is refused with `NOT_GLOBAL_MEMORY` and a tool hint |
| Search | Searches memory entries and session history | Memory only | `memory_search`; session search is `session_search` | Implemented: `GLOBAL.md` and `GLOBAL.archive.md` only |
| Forget | Forgets by session, turn, kind, or tag | Global only | `memory_forget` without the session filters | Implemented: `topic` or `entryId` only |
| Archive | Keeps removed entries searchable | Global only | Global archive; business history stays in its workspace | Implemented: `GLOBAL.archive.md`; the workspace archive is legacy data |
| TTL and expiry | Expires `open` and `files` after 3 and 14 days | No | Removed with the dispatch namespace | Delete: no live path; the legacy reader keeps the rule only to parse old files |
| Snapshot injection | Per-turn memory snapshot | No | Static prompt plus tool queries | Implemented: removed; the injection surface is empty |
| Summary generation | Writes per-turn business entries | No memory entries | Compaction summary only, not memory | Implemented: the per-turn summary job is removed |
| Global and personal preference sharing | Mixes cross-workspace facts with persona and style | Split | Global memory for facts; personality for persona and style | Implemented: persona and style belong to `personality_apply` (`candidates` / `writingRules`) |

Intent cards are not a memory capability; they are workspace records and never enter the global memory store.

Implementation status after Step 4: every row is implemented as its Action cell states. The injection surface is empty, so no memory entry — global or legacy — is injected; confirmed global entries are read only through `memory_search`. The legacy modules named in section 10.3 remain for the migration and old-file parsing, and the `memory` settings row is retained but inert until that shell is removed.

## 14. Deployment acceptance for Steps 3 and 4

Nothing in this section has been checked on a deployed Windows host. It is the checklist for the person who syncs this branch, deploys it tomorrow, and continues the work there. **CI** means the branch's automated suite already covers the item; **Deploy** means a real process, a real Session, or the running GUI is required, or the item must run against the real `$DSH_HOME` and real workspaces, and the suite cannot prove it. Do not tick a **Deploy** item from the test suite alone, and do not report Steps 3–4 as deployed-accepted before they are ticked.

### 14.1 Ordinary session: no per-turn memory injection

- [ ] A fresh ordinary workspace Session, after at least three turns with at least one `memory_write`, has zero `user/message` events whose `source.kind` is `memory` in its durable log, and zero memory bytes. CI: the injection test (`neither a legacy workspace file nor the global file is injected per turn`, `packages/uitstalie/memory/tests/provider.spec.ts`) asserts no memory message after one write and one completed turn; the multi-turn count is a deploy check. Deploy: read the real Session's log or surface and count.
- [ ] The assembled system prompt has no section named `memory-state`. CI: the same spec asserts the assembled prompt. Deploy: inspect the prompt in the running host.
- [ ] A resumed Session over an existing `MEMORY.md` receives no snapshot. CI: no dedicated resume test; the snapshot code and its startup hook are removed, and the injection test asserts no memory message on a fresh Session. Deploy: open a Session in a workspace whose `MEMORY.md` already holds entries.
- [ ] No "Memory updated" message appears after a write, and no "Memory snapshot" message appears after a completed turn. CI: the injection test asserts a completed turn and a write leave zero memory messages; the literal strings are removed with the snapshot module. Deploy: perform one write and one completed turn in the GUI.

The per-turn summary job is removed, so no summary-failure notice is appended anymore. If a `form: 'notice'` memory message still appears, it is a stale code path and must be treated as an injection regression.

### 14.4 Step 4: global-only memory and migration

- [ ] The dry-run report names, per file and entry, the class, the proposed topic, the reason, the byte count, and the target path, and it writes no memory data. CI: `the dry run reports files, entries, classes, bytes, and the target without writing data` (`packages/uitstalie/memory/tests/migration.spec.ts`). Deploy: run `migrate-global-memory.ts --workspace <dir> ...` against every registered workspace and confirm that `$DSH_HOME/memory` is unchanged.
- [ ] Apply refuses a report hash that no longer matches a fresh scan and writes nothing on refusal. CI: `apply refuses a report hash from another scan`. Deploy: repeat an apply with the stale hash.
- [ ] Every changed file is backed up before the first write, and a rollback restores the exact bytes; the old `MEMORY.md` parses before apply, after apply, and after rollback. CI: `apply migrates only confirmed global entries, backs up every changed file, and keeps old files parseable`, `rollback restores the exact original bytes and makes the first report reproducible`. Deploy: inspect `$DSH_HOME/memory/migration/runs/<run-id>/`, apply on a copy of one real workspace, then roll back.
- [ ] `$DSH_HOME/memory/GLOBAL.md` contains only confirmed global entries; business, dispatch, persona, and unclassified text is absent and listed as discarded in the report. CI: the same apply spec. Deploy: read the global file after a real apply.
- [ ] The injection surface holds no memory entry: with both a legacy `MEMORY.md` and a populated `GLOBAL.md`, a Session receives no memory-sourced message and no `memory-state` section. CI: `neither a legacy workspace file nor the global file is injected per turn` (`packages/uitstalie/memory/tests/provider.spec.ts`). Deploy: open a Session and inspect its prompt and log.
- [ ] A business write is refused with `NOT_GLOBAL_MEMORY` and a tool hint, and a completed turn writes no memory entry. CI: `a business write is refused with the workspace tool hints`, `a completed turn writes no memory job, no MEMORY.md, and no memory message`. Deploy: call `memory_write` with a business fact, then complete a turn.

The dry run has run on the seven real workspaces; [the dry-run review](memory-migration-dryrun-review-20261118.md) records 23 of 27 global candidates outside the global class and the business-history retrieval gap, so the apply item above stays unchecked.

### 14.5 Not provable in CI

- A real Windows deployment, the GUI, a process restart and resume, the real multi-workspace registry, and the real memory files are outside the suite. The **Deploy** items above are the manual gate; they stay unchecked until a person checks them on the deployed host.
- The migration deliberately does not run in CI against real data. Its reports, backups, and rollback are proven on temporary `$DSH_HOME` and temporary workspaces; the real apply remains a person's confirmed step, not an automated deployment action.
