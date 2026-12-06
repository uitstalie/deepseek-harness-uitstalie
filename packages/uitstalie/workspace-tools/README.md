---
description: "The workspace information toolset: workspace_sessions, workspace_intents, workspace_tasks, workspace_message, and workspace_artifacts scoped to one registered workspace, with the durable task, intent-card, message, and artifact state they aggregate."
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-tools

English | [中文](README.zh.md)

## Summary

`dsh-workspace-tools` provides the workspace information toolset. It registers one capability with the `dafeiyu` organizer, which wires the tools onto every agent, so an ordinary workspace session and the super agent share one contract. The toolset owns no fact that another store owns: sessions come from `ctx.sessionQuery`, workspaces and their session accounts from `ctx.workspaceRegistry`, and artifact content from the workspace directory. It stores only dispatch tasks and their receipts, intent cards and their versions, messages, and artifact references under `$DSH_HOME/workspaces/<workspace-id>/`.

## Table of Contents

- [Use this package](#use-this-package)
- [Tools](#tools)
- [Scope](#scope)
- [Storage](#storage)
- [Workspace registry dual write](#workspace-registry-dual-write)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)


## Use this package

Mount the row after the organizer, store, session-query, filesystem, and workspace-registry rows:

```yaml
- id: workspace-tools
  name: '@deepseek-ai/dsh-workspace-tools'
```

The provider injects `dafeiyu`, `dshStore`, `sessionQuery`, `workspaceRegistry`, and `fs`; a profile without the workspace registry refuses the load.


## Tools

Every tool is registered at `minRole: 'subagent'`; the caller's workspace is the default scope. Reads are open to every agent; mutations check the caller's role inside the tool.

Each composite also projects one fine-grained tool per action, named `<composite>_<action>` (for example `workspace_sessions_run` or `workspace_tasks_receipt`). A projection fixes the action, keeps only that action's parameters, and declares its own `minRole` (reads `subagent`, mutations `agent`), so a preset can allow one action without paying for the composite schema. The composite names stay registered for one release as deprecated aliases; both forms call the same implementation.

A projection is declared with `deferLoading: true`: the registry keeps it, but a first request loads it only when a tool addition activates it, so the split never enlarges an existing face.

| Tool | Actions | Result |
|---|---|---|
| `workspace_sessions` | `list`, `list_workspaces`, `get`, `run`, `start`, `append`, `prompt`, `stop`, `abort`, `fork`, `archive`, `compact`, `delete` | Session summaries with status, current turn, current activity, latest progress, and task id; `get` adds recent progress, the queued inbox count, artifact count, roster creator and archiver stamps, and `contextUsage` on a live Session, which is the projected occupancy of the next request divided by the routed window. `run` starts a new Session by default and delivers one text to the Session an explicit `sessionId` reuses; `new_session: true` and `start` also open a fresh Session. `stop`, `abort`, `fork`, `archive`, and `compact` control the Session; `stop` also cancels the work the Session still owns (subagent descendants and background jobs) when its own turn already ended, reporting `alreadyIdle` only when no owned work remains; `delete` refuses while the host exposes no Session delete API. A reused `run`, or any `append`, `prompt`, or `abort`, into a Session at or above the 30% context gate is refused before anything is admitted or cancelled (`WORKSPACE_SESSION_CONTEXT_GATE`); the error names the exact `remedy` calls, and it is the same `contextUsage` the roster shows. A target the host cannot measure is delivered and marked `unmeasured`; `start`, `run` without `sessionId`, and `fork` do not gate. A compact refusal keeps its engine code: `code=summary` (tool code `WORKSPACE_SESSION_COMPACT_NO_REDUCTION`, or `compacted: false`) means no smaller history is possible, so the remedy is a new Session with `new_session: true` and a handover task instead of a retry; `code=busy` means the turn still runs or another compaction holds the lock |
| `workspace_tasks` | `list`, `get`, `create`, `update`, `receipt` | Task summaries filtered by status and assignee; `get` returns the task, its receipts, its target session, and its artifact references; `create` needs only `workspace` and `goal` — `acceptance`, `boundaries`, and `taskType` default, and naming `intentId` with `intentVersion` is what turns on the card gates; `update` moves the state machine; `receipt` appends the alignment checklist |
| `workspace_message` | `send`, `read`, `status`, `retry` | `send` delivers a message or follow-up with artifact citations and returns its id, status, and delivery receipt; a repeated `requestId` returns the first result. `read` returns one message by id, or a page filtered by target session; `status` reports delivery state, failure reason, and attempts; `retry` re-delivers one `failed` message under its original identity |
| `workspace_artifacts` | `publish`, `reference`, `request`, `requests`, `grant`, `list`, `resolve` | `publish` hashes one file inside the workspace root and records an immutable reference; re-publishing unchanged content returns the recorded version. `reference` attaches a published reference to a message or task. `request` resolves one recorded version in the caller's workspace and answers `pending` across workspaces until the holder decides; `requests` lists the pending cross-workspace requests the workspace holds, and `grant` records the holder's version-scoped grant or denial with an expiry. `list` returns the latest reference per artifact; `resolve` compares one recorded version with the file and answers `ok`, `changed`, `missing`, or `denied` |
| `workspace_intents` | `create`, `get`, `confirm`, `correct`, `history`, `metrics` | One card version with source-annotated goal, acceptance, boundary, and output-form items; `confirm` and `correct` append state; `history` pages versions; `metrics` summarizes dispatch alignment |

`list` actions page with an opaque cursor and a default page of 20 items, capped at 100. Summaries bound their text; raw turns stay behind `session_event_read`, and file content stays behind `read`.

**Decision ledger and state card.** Each dispatch appends one row to `<home>/workspaces/<id>/decisions/log.jsonl`: `{ id, at, request, judgment, target, result, pointer: { sessionId, seqFrom, seqTo, taskId } }`. The dispatching Session writes it before any text is delivered (`workspace_sessions.run` and `start`), so the record never depends on the executor: a failed write refuses the dispatch (`WORKSPACE_SESSION_DECISION_UNRECORDED`) and nothing is delivered, while a delivery the host refuses appends a second row with `result: "failed"` and leaves the pending row as written. A task stores only the decision ids (`decisions`) and its latest state-card version (`stateVersion`), so the task-to-decision index rebuilds from the ledger and the task records. The state card is two files: `state/workspace.md` (the open-case index, one line per open case) and `state/cases/<task-id>.md` (request, judgment, target, status, next step, decision ids). Every write mints `{ version, hash }` — an integer plus the first 12 hex digits of the body's SHA-256; the hash is recomputed from the body on read, so a body edited without its header still differs. `workspace_tasks.receipt` may report the `stateVersion` it worked from; a different version or body hash marks the receipt `stale` (the receipt still lands) and sets `stateStale` on the task, and `run`/`start` report `stale` when the task's recorded `stateVersion` no longer describes the card. `workspace_tasks.get` returns both fields, and no new read-only tool is added. A `receipt` that carries `status: done` closes the task. `update` moves a task to `in_progress`, `waiting_review`, `blocked`, or `cancelled` and refuses `done`: a `done` receipt is the only way to close a task. `create` writes the task's state card version 1, so every task this build creates has a card; a `done` receipt must cite the current `stateVersion`, read with `workspace_context`. A task record written before cards existed has none: its `done` receipt must cite that record's `updatedAt` as `taskUpdatedAt` instead, mints version 1, and reports that version; a citation that no longer matches the record marks the receipt `stale` without blocking it.

**Decision residency.** The ledger is append-only and never trimmed, so a read decides what it shows. `workspace_tasks` with `action: "decisions"` answers the resident set — every open decision plus the most recent closed ones (`decisionResidentClosedRows`, default 7) — with the ids of the rest as `archived`; the same action with a `query` reads the archive by decision id or term. A closed decision older than `decisionPointerTtlDays` (default 7) keeps its five elements and loses its `pointer`, and reports `pointerExpired`, so an old decision cannot pull its reasoning back into the conversation. Closure is derived on read: the row closes when the task it cites reaches `done` or `cancelled` (`closedAt` is that task's `updatedAt`), or, for a row that cites no task, when its delivery failed. Nothing expires on a timer — age is computed when someone reads.

**Task budget.** A task carries a dispatch budget — `maxRounds` (default 3), `maxTokens` (200,000 context tokens), and `maxWallClockMs` (7,200,000 ms), overridable on `workspace_tasks.create`. A dispatch written to the ledger counts one round, the token figure is the highest occupancy observed on a dispatch target, and the wall clock runs from the task's first dispatch. `workspace_sessions.run` and `start` check all three before the decision row is written and refuse an over-budget dispatch with `WORKSPACE_BUDGET_EXCEEDED`, delivering nothing; the budget never retries or downgrades by itself, so the caller reports to the person. Reviews run as a `subagent` task whose prompt restricts it to reading and reporting — the `reviewer` preset stays available but is not used for spawning — and the reviewer answers with `workspace_message.send`.

`start`, and `run` when it opens a new Session, seed that Session's log with the dispatcher's permission policy as `source: 'delegation'` events: its `auto` or `danger-full-access` preset, its effective sandbox mode, and a pinned `never` approval policy (a dispatched Session asks the user nothing directly; the dispatcher relays questions). A composition without the preset, sandbox-policy, or approval service dispatches without the corresponding event.

Task-bound completion notices are a separate, notification-only path. With `completionNotice: task-bound` (default `off`), a turn that ends in a Session named as a task's `targetSessionId` sends the task's `dispatcherSessionId` one queued user message whose first line starts with `[workspace-task-settled]`; an idle dispatcher is woken for a new turn and a running one handles it after its current turn. A turn that already sent a task-bound message is not announced, and a turn opened by a notice produces none, so the notice cannot chain. `done` and `cancelled` tasks stop notifying; one task gets at most `noticeMaxPerTask` notices (default 32) inside `noticeTtlMs` (default one day). A delivery failure, a missing controller, or an archived dispatcher is logged and never fails the executor turn. Configure it on the `workspace-tools` row with `completionNotice: task-bound`.

Delivery is an explicit tool call. `workspace_message.send` validates the target session, the cited artifact versions, and the caller's scope, then hands the bounded text (600 characters) to the host Session controller. A turn that calls no send delivers no message; the only turn-end delivery is the task-bound completion notice above. A same-workspace send is always allowed. A cross-workspace send is authorized in three ways: a task binding in the caller's workspace (`targetSessionId` the caller, `dispatcherSessionId` the target); the super agent opening a delivery; or a reply to a Session that already delivered into the caller's workspace. Every cross-workspace delivery is recorded in the receiving workspace as a dispatch relation, so the receiver replies by `targetSessionId` alone, with no task and no reload needed. The recorded relation is published as the `workspaceDispatchRelations` service, where the session-query tools ask it one question — did this caller dispatch into that target — before allowing a cross-workspace read; the answer is exact and direction-sensitive, so receiving a delivery never authorizes reading the sender. `priority: "urgent"` needs one of the three validated `urgentReason` cases (a wrong conclusion being acted on, a stop order, or a user instruction change) and steers the target's current step, falling back to the queue when the target is idle.

An artifact reference is immutable at publish time: `{ artifactId, workspaceId, path, sha256, size, version, kind, sessionId, taskId?, createdAt }`. The artifact id is stable per `workspace|path|kind`, and publishing a changed file appends a version. A message or task stores the cited `artifactId`, `version`, and `sha256`; later file changes do not rewrite the citation, and `resolve` reports `changed` or `missing` instead of silently following the new content.

`workspace_tasks.create` requires `workspace` and `goal`; `acceptance`, `boundaries`, and a six-category `taskType` default to empty lists and `other`. A card is optional: naming an `intentId` with its `intentVersion` applies the card gates — a missing field or card refuses with `INTENT_INCOMPLETE`, a proposed version with `INTENT_UNCONFIRMED`, a superseded or non-current version with `INTENT_STALE`, a card from another workspace with `INTENT_SCOPE_MISMATCH`, and an uncovered card point with `INTENT_COVERAGE_MISSING`. There is no default coverage pass: every card point needs a coverage entry or an explicit `nonCoverage` reason. `receipt` appends one alignment entry per card point with evidence; a `not_satisfied` acceptance point or a `violated` boundary moves the task to `waiting_review` or `blocked`, never `done`.

## Write lease

One checkout has one writer, and a write that finds it taken waits its turn. The plugin wraps `tools/execute`: every write-class call takes the workspace write lease before its tool body runs and gives it back when that body settles, so two Sessions share the checkout per call instead of one Session owning it for a whole turn. Read-class and exempt calls never acquire; each tool declares its class at registration through `ToolDefinition.lease`, and a definition built at runtime without one is a write that the guard reports once by name. The record lives at `$DSH_HOME/workspaces/<key>/lease.json`, where the key is the registered workspace id or a hash of the canonical checkout, the waiting calls queue at `lease-queue.json` beside it, and each acquisition, queue join, refusal, reclaim, release, and loss appends one JSON line to `$DSH_HOME/logs/workspace-lease.jsonl`.

- A write that finds the lease taken joins a first-in-first-out queue: each call appends one entry with a monotonic sequence number, and a call may take the lease only while it is the queue head, so arrival order is grant order and a later call never overtakes an earlier one. One short-lived `lease.lock` file makes each read-decide-write step atomic across every process sharing the home, and a waiting call polls the record and the queue instead of holding the checkout. A Session already holding the lease that starts another write call re-enters immediately, so its own parallel calls cannot deadlock behind it.
- A wait that exceeds `queueTimeoutMs` (two minutes by default) leaves the queue and fails with `WORKSPACE_LEASE_QUEUE_TIMEOUT`, naming the holder, the queue position, and the moment a stuck record becomes reclaimable. `WORKSPACE_LEASE_HELD` marks a refusal with no queue, which happens only when queueing is off (`queueTimeoutMs: 0`). A waiter whose call is cancelled, whose Session ends its turn, or whose Session is disposed leaves the queue, so the calls behind it keep moving. A writer whose lease another Session reclaimed is refused with `WORKSPACE_LEASE_LOST`, which names the current holder and the moment the record becomes reclaimable.
- The record is released when the tool body settles, on the holder's turn end, on Session disposal, and when another Session archives the holder; the archive release audits `operation: "session archived"` and leaves every other lease alone, including when that Session holds none. A holder whose body runs long renews the record every few seconds, so the queue does not reclaim a live writer; a record whose process is gone, or that was not renewed for one idle window (ten minutes), is reclaimed by the queue head, and the eight-hour hard cap always applies. The next writer reclaims an expired record and bumps its fencing generation.
- The class comes from each tool's own registration, so the guard holds no second table of names to drift from it. `read` covers tools that change no checkout content (`read`, `glob`, `grep`, session, memory, web, and IM reads, `todo_write`, `present`, `skill`, subagent inspection); `exempt` covers control-plane writes outside the checkout (`workspace_*` records and their projections, memory writes, subagent and workflow control, schedules, IM publications, Office conversion); `write` covers everything that mutates the checkout (shell, the file editors, `tool-dsh-store`, and `im_read_file`, which stages downloaded media into the workspace). `workspace_sessions`, `persona_state`, and `plugin_manager` still resolve their class from the call's action, and their fine-grained projections are exempt.
- Configuration: `mode` (`enforce` by default; `observe` audits the conflict and never refuses or queues for it), `idleMs`, `maxMs`, and `queueTimeoutMs`.


## Scope

The calling session's workspace is the registry account that lists the session, or the registered workspace whose canonical path equals the session's canonical cwd. A call may address another workspace only by its registered id, and that read is written to the host log. A directory path, an unregistered id, and a subdirectory of a registered workspace all take the same refusal: register the directory as a workspace first. A session whose id is not on the resolved workspace's account is not found there, so a cross-workspace question cannot be answered implicitly. `workspace_message.send` may address another workspace by its registered id, or by the target Session's own registration: the super agent may open a cross-workspace delivery, a task binding may authorize a return, and any Session may reply to one that already delivered into the caller's workspace. Every cross-workspace delivery is recorded in the receiving workspace.

`workspace_intents` follows the same scope. One card belongs to exactly one workspace; a cross-workspace request creates one card in each target workspace, and each card keeps the user's original words verbatim. Reading a card from another workspace requires the explicit id and is recorded. A task that references another workspace's card is refused with `INTENT_SCOPE_MISMATCH`.

`create`, `confirm`, and `correct` on an intent card are open to any agent in the workspace until a card UI exists; a cross-workspace write requires the super agent. Task creation and every task state change are open to agents in the workspace; the session named as a task's target may update that task and append its own receipt. Every `requestId` is optional: the tool generates one when omitted, and an explicit key makes a retry idempotent.


## Storage

Records live under `$DSH_HOME/workspaces/<workspace-id>/`: `tasks/<taskId>.json`, `messages/<messageId>.json`, `dispatches/<sourceSessionId>~<targetSessionId>.json` for the reply relations, `artifacts/<artifactId>.json`, `grants/<artifactId>-v<version>.json`, `requests/<requestId>.json`, `sessions/<sessionId>.json` for the roster, and `intents/<intentId>/` with `index.json` plus `versions/<n>.json`. Each file is validated on read, because a durable record is an untrusted boundary; a record that does not match its schema fails with `WORKSPACE_RECORD_CORRUPT` instead of being skipped. Version skew follows one rule: a top-level field the reading build does not name is kept, not refused — it stays on the parsed record, so the next rewrite writes it back, and the read logs the field names. Damage still fails, because every field the schema does name is validated in full: a wrong type, a missing required field, an out-of-enum value, or an unparseable file is `WORKSPACE_RECORD_CORRUPT`. A build that names fewer fields than the writer therefore reads the record instead of failing the whole workspace, which is what a newer record meeting an older install used to do. An artifact record holds every published version, and `resolve` checks the selected version's recorded SHA-256 against the file inside the workspace root.

A card index holds the current state of each version, the latest active version, per-item confirmation times, and the version list; each version file holds the immutable card content and is never rewritten. A correction appends a version and leaves the superseded one readable; confirmation changes only the index. A proposed version carries one consolidated confirmation request with a stable id. An intent id is derived from the workspace and its idempotency key, so a retried create returns the version it already wrote.

### Workspace registry dual write

`$DSH_HOME/storages/workspace.json` is a versioned unit (`workspace` v2) written by the workspace registry itself, so no consumer can wrap that write. The registry's medium is chosen by the `storage-domain` route: the toolset registers the `workspace-route` backend, which forwards to that unit in `legacy` and `dual` and serves `$DSH_HOME/storages-v3/workspace.json` in `unified`. The toolset therefore registers a mirror on the domain facility (`ctx.storageDomain.registerMirror`) and projects every committed registry state into two index documents under `$DSH_HOME/workspace/`: `registry.json` (v1, entries plus order, default Workspace, and the session and projection-cache pointers) and `archived.json` (v1, the archive set). The v2 unit stays authoritative for the whole window: the mirror only ever reads it, and a projection that disagrees with it is refused instead of written.

`DSH_WORKSPACE_STORAGE` selects the mode; an absent or empty value is `legacy`.

| Mode | Writes | Reads |
|---|---|---|
| `legacy` (default) | the v2 unit only; no mirror is registered | the v2 unit only; the index is not consulted |
| `dual` | the v2 unit, then both indexes after every commit | the index first; the v2 unit when no index exists (counted); `WORKSPACE_STORAGE_DIVERGED` when both exist and disagree |
| `unified` | the routed unit (`storages-v3/workspace.json`) and both indexes | the index only; a unit without an index is `WORKSPACE_STORAGE_INDEX_MISSING` |

An unrecognized value fails at load with `WORKSPACE_STORAGE_MODE_INVALID` instead of falling back to a layout. The first `unified` open copies the v2 unit's document into the routed location and never writes the v2 unit again; an existing routed document is not overwritten, and a per-record unit refuses the copy with `WORKSPACE_STORAGE_ROUTE_UNSUPPORTED` instead of opening empty. The v2 unit stays readable as the rollback copy and as the seed source.

`workspace/.dual-write.json` holds the window's counters: `legacyReadHits` (reads served by the v2 unit because no index existed), `lastVerify` (`at`, `ok`, `differences`, `mode`), and `lastMirror` (`at`, `ok`, optional `error`). The mirror records both after every commit, and `verify` records `lastVerify`. A present-but-unreadable counter file throws `WORKSPACE_STORAGE_COUNTER_CORRUPT` rather than reading as "no hits yet".

The document's `mode` belongs to the writer: only a mirror write sets it, and it names the process that projected the index. A verify never touches it — it records its own environment as `lastVerify.mode` — because a diagnostic shell's `DSH_WORKSPACE_STORAGE` says nothing about the running app. Until a mirror write has happened, `mode` is absent and `status` reports no writer mode instead of guessing one.

The window closes only when all four conditions hold: `dual` has been in force at least seven days, every day's verify reports no differences, `legacyReadHits` has been zero for seven consecutive days, and a rollback drill on a copy succeeded. `scripts/workspace-storage-migrate.ts` runs `migrate`, `rollback`, `verify`, and `status` (`--home` defaults to `$DSH_HOME`); `rollback` removes both indexes, the migration state, and the counters, and restores the v2 unit's archive set.


## Model Experience

### The workspace toolset

#### What the model sees

Every agent in a workspace sees the five composite tools and their fine-grained projections as fixed schemas, and one static system-prompt section named `workspace-directory` (order 700), which names the registered-workspace count and points at `workspace_sessions` with `action: 'list_workspaces'` for the id, title, role, and session-count index. The pointer is the same for every session and carries no status, task, or memory data, so the prompt prefix stays stable; the index is read only when an agent is about to dispatch. Results are bounded summaries: a page holds at most 100 items, activity and progress are one-line strings, and neither file content nor a transcript is returned. `workspace_sessions` with `action: 'get'` is the answer to "what did I do last turn": it returns the session's recent progress and current activity from its own log, so the model queries the session store instead of relying on a memory notice. `workspace_message.send` and `workspace_artifacts.publish` are the only delivery paths: a message carries citations, and a published reference is attached to a message or task without copying the file. `workspace_intents.get` returns the card version with one stable point id per item, so `create` and `receipt` can name a point without repeating its text. A proposed version returns its confirmation request; a task cannot be dispatched until the version is active. `workspace_tasks.get` returns the alignment checklist recorded on each receipt, so drift appears as a list.

#### Token effect

Fixed schema cost on every request where the agent sees the tools, plus the bounded result of each call and the static `workspace-directory` pointer (one line, independent of workspace count; the index is a separate on-demand call). The five composite schemas carry the action enums, filters, card items, coverage, and alignment, which is the largest fixed part of the contribution. A preset that allows a projection instead sees only that action's parameters; the shipped tier presets keep the composite aliases, so their faces are unchanged until the aliases retire.

#### KV Cache effect

Prefix-stable while the tool definitions and their visibility are unchanged. Every result is an ordinary tool result appended after the reusable prefix, so a call invalidates no earlier entry.


## Known Limitations and Deferred Work

- **No card UI in this step** — `confirm` and `correct` are model-facing; any agent in the workspace drives them, and a user decision reaches the store through the super agent. Without a card UI, a proposed version is still activated by an agent, not by a person.
- **`delete` needs a host API** — `workspace_sessions.delete` refuses while the host `SessionController` exposes no delete method; `archive` is the only hide path today, and the Session log stays on disk.
- **Pending artifact requests are pull-only** — a cross-workspace `request` queues one pending entry per requester Session and version under `<workspace>/requests`; nothing pushes a notice, so the holder has to read `workspace_artifacts.requests` to see who is waiting.
- **No write badge** — the Session list does not show which Session holds the write lease, and a waiting call reports its queue position only in the timeout refusal.
- **A subagent write runs under its ancestor's lease** — a call whose Session has an ancestor holding the lease in the same process does not acquire again, because it runs inside that ancestor's tool call; an unrelated Session, or a child in another process, still queues.
- **Every shell call is a write** — the design's shell read whitelist is not implemented; `pwsh` and any terminal tool always acquire.
- **Status is derived, not stored** — `running` comes from the live agent, `done` from the registry archive set, `blocked` from the last `turn/end` reason, and every other session reports `idle`.
- **A workspace's session scan reads every accounted log** — `workspace_sessions` folds status from each session in the account before paging, so a workspace with many sessions pays for each log read on every list call.
- **Dual-write counters are advisory** — `legacyReadHits` is incremented by a read-modify-write over one file, so two processes counting at the same instant can lose one. The count can only undercount; the dated `lastVerify` rows are the authoritative evidence for the window.


### Dev Note

- `src/api.ts` registers the capability; `src/tools.ts` fixes the registration order.
- `src/scope.ts` owns workspace resolution and the cross-workspace record; `src/delivery.ts` owns the Session-controller seam for `workspace_message.send`; `src/prompt.ts` renders the workspace-directory pointer; `src/store.ts` owns the task, message, and artifact directories and their read validation; `src/intent-store.ts` owns the append-only intent card; `src/intent-rules.ts` owns source rules, point ids, coverage, and alignment; `src/paging.ts` owns the cursor.
- `tests/workspace-tools.spec.ts`, `tests/intents.spec.ts`, and `tests/delivery.spec.ts` run through the real agent loop, organizer, store, session-query, and filesystem, with an in-memory workspace registry. The delivery spec substitutes only the host Session controller, which records the admitted prompt.
