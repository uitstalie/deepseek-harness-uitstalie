# Dispatch control and operating overview

English | [中文](dispatch-control-and-overview.zh.md)

Status: implemented; code and offline test coverage are in source and `origin/cli-desktop`; not included in the currently installed Windows build | 2026-12-25; status synced 2026-12-26 | Source: user instruction to improve dispatch capability and big-picture awareness (“调度能力和大局观现在变得如此之差，dev需要改进。写入v4.5的设计变更去”) and the 2026-12-25 reply on the open points | Open points a–f confirmed as recommended; g keeps the 2026-12-24 audit status; no product decision remains pending. Final isolated-scenario replay and completion-notice noise observation have not been run and require authorization; see section 8.

> Target-design note (2026-12-30): the `workspace_index` behavior described here, including its `AGENTS.md` pointer block, records the current implementation. Under [Tool-first FWK redesign](fwk-tool-first.md), the single model-facing `refresh` tool generates and refreshes FWK-managed guidance, including the guide region in `AGENTS.md` and the workspace index `.dsh/workspace/index.md`; `workspace_index` stops writing `AGENTS.md` and its generated-map role is replaced. Update this record together with the implementation.

> Target-design note (2026-12-31): [Decoupling task, messaging, and write coordination from the workspace plugin](coordination-runtime-decoupling.md) extends and supersedes the ownership, lifecycle, and execution-relation parts of the write reservation in sections 3 and 6 of this document, and replaces the rule that a task terminal state releases a reservation. The implementation described here remains the current behavior until migration code lands; the read-only overview stays a consumer of the owners named in the new design.

## 1. Problem and evidence

The current workspace write lease in `packages/uitstalie/workspace-tools/src/lease.ts` serializes one write-class tool call at a time per canonical workspace root. A call releases the lease when its own tool body settles; `turn/end` and session disposal also release any hold a call left behind. The lease does not own a workspace for the lifetime of a task, and no conflict check exists before a dispatch or a message delivery. In a recent session the super agent started a second write task while a task in this repository was still finishing; the user had to stop one manually.

Completion and overall delivery have become disconnected. A task can look done while its changes remain only in the worktree or in a local commit. No single call shows the combined uncommitted and unpushed state, so the user has had to repeat the requirement that every completed commit must be pushed.

The super agent assembles the whole picture by reading sessions, tasks, and messages once per workspace. State changes between those calls, and over a long-running session the agent loses sight of other work and of the user's standing constraints.

Task-bound completion notices are implemented in `packages/uitstalie/workspace-tools/src/completion.ts` and specified in [Dispatch completion notice: wake the dispatcher](../dispatch-completion-notice.md). The `completionNotice` configuration defaults to `off`, so when an executor ends its turn without sending a report, the dispatcher is not woken.

## 2. Goals and non-goals

### Goals

- Each workspace root has at most one dispatch-level write reservation at a time.
- Read-only dispatches can run in parallel.
- The super agent can read one global overview of all registered workspaces.
- Supervision discipline makes the super agent use the overview before dispatch, before answering a status question, and after a report or notification, and check the user's long-term delivery requirements.

### Non-goals

- Not file-level locks, automatic merge, or cross-workspace transactions.
- Does not protect writes by processes outside DSH.
- Does not automatically commit, push, pull, merge, stop sessions, kill processes, or decide for people.
- Does not produce model summaries or call a model in the overview.
- Does not write dispatch state or the overview into memory, and creates no memory copy.
- Does not inject status every turn; the prompt prefix stays cacheable.
- The first version does not require new UI; a later dashboard can reuse the same data.
- Does not revive intent cards, confirmation chains, or hard contract gates.
- Does not introduce a hard understanding or delivery gate.

## 3. Write reservation

### Granularity and ownership

- The reservation is keyed by the canonical workspace root, the same key the write lease uses. At most one write reservation exists per workspace root at a time.
- v1 treats a workspace containing multiple repositories as one scope. Splitting by checkout is deferred to a later version (open point (f), user-confirmed).
- A reservation binds a target session and an optional `taskId`. A read-only dispatch takes no reservation.
- The reservation is durable state owned by `workspace-tools` on the host, outside the checkout, under `$DSH_HOME/workspaces/` beside the existing lease state and keyed by the canonical root key; it writes no file in the checkout. It records the canonical root, holding workspace and session, title, task id when present, acquisition time, and binding generation. A generation distinguishes a new holder from a released or reclaimed predecessor.

### Acquisition and conflict

- `run`, `start`, `append`, and `prompt` declare `access: 'write'` when the dispatched work may write and `access: 'read'` for read-only work. The implementation requires an explicit value with no default for `read` or `write`; a missing value is a call error (open point (a), user-confirmed).
- The dispatcher acquires the write reservation before delivery or continuation. If another session holds it, the call fails before delivery with `WORKSPACE_WRITE_RESERVED` and reports the holder: workspace, session, task, title, and acquisition time.
- A refused call sends no first message and changes no session or task state. The dispatcher does not queue by default; it may wait for a completion notice or report, stop the holder, or ask the user.
- A read-only dispatch never conflicts and never takes a write reservation.
- Other lifecycle actions and control-plane tools, including `stop`, `abort`, `archive`, `delete`, and exempt writes, do not acquire a write reservation; the holder's reservation is released as described below.
- Every refused acquisition appends one bounded conflict record to the reservation audit so the overview can show a write conflict as attention; it sends no message and changes no session or task state.

### Lifecycle and recovery

A reservation bound to a task remains held while the task is `pending`, `in_progress`, `waiting_review`, or `blocked`. It is released when the task reaches `done` or `cancelled`. An idle turn does not release a task reservation: waiting for the user or for review still occupies the workspace root.

A write dispatch without `taskId` holds its reservation only for the delivery through the end of the turn that consumes it. Multi-turn write work must use a task to keep the reservation.

A record is stale when the host or process that owns it is gone, its target session is archived or deleted, or its task is terminal or missing. A live task waiting for the user or review is not stale.

On a handover or replacement session, the old holder releases or is stopped before the new session can acquire the reservation for the same task. There is no silent concurrent transfer: a write dispatch to the new session fails with the holder report while the old reservation remains.

Host restart, process death, and stale records are reclaimed at startup and when acquisition checks the record. Reclaiming does not mark a task done. A write reservation binding is generation-bound; after release, reclaim, or transfer, the old binding is invalid and write tools for that work are refused until a new write dispatch acquires a fresh generation.

| Event | Effect on the write reservation |
|---|---|
| Task reaches `done` or `cancelled` | released |
| Target session is stopped, aborted, archived, or deleted | released |
| Target turn of a taskless write dispatch ends | released |
| Host restart, owning process death, or a stale record is detected | reclaimed |
| Handover or replacement session | old holder must release or be stopped before the new session acquires it |

### Execution relation and deadlock

- Every write-class tool first checks the dispatch write reservation or binding, then uses the existing per-call write lease. Control-plane exempt tools are unaffected.
- Each dispatch records an access binding on the delivered work: `read` binds that work read-only, and `write` binds it to a reservation generation. A write tool resolves the binding of the current turn or task; an unbound turn, such as a direct user turn, is handled as a session without a reservation.
- A read-only binding refuses write-class tools with `WORKSPACE_DISPATCH_READ_ONLY` (open point (b), user-confirmed), so that work cannot write silently. A later explicit write dispatch for the same session is a new binding and may write only after it acquires a reservation.
- A write binding is valid only while its reservation is current. After release, reclaim, or transfer the binding is invalid, and write tools for that old work are refused; a new write dispatch must acquire a new generation.
- A session without a reservation, such as a session opened directly by the user, is refused on write-class tools while any write reservation exists on the workspace root, with the holder report. With no reservation it follows the existing per-call lease and cannot evict an existing reservation.
- There is no deadlock: one dispatch reserves one workspace, holds at most one reservation, and waits by default for none. Control-plane `stop` and `abort` can always run, and a stale reservation is reclaimable.

## 4. Operating overview

### Read-only entry and scope

The implementation exposes the overview as a read-only entry named `workspace_overview`, as confirmed in open point (c); the alternative is an `overview` action of `workspace_sessions`. It aggregates the workspace registry, session store, tasks, messages, and write reservations. It writes no store, calls no model, and creates no second copy of task, message, or session data. The super agent sees all registered workspaces by default; another agent sees its own workspace or its allowed scope.

### Content

All fields are projections from their owners, except the write reservation.

| Part | Fields or rule |
|---|---|
| Workspaces | id, title, role, root, session count, and open-task count |
| Sessions | active session id, title, role, status, `currentTurn`/`currentActivity`, `latestProgress` and its time, bound `taskId`, pending inbox count, optional `contextUsage` |
| Open tasks | id, title, status, `targetSessionId`, `dispatcherSessionId`, `updatedAt`, and a recent receipt summary; a projection only, with no state ownership |
| Write reservations | scope, holding session, task, title, acquisition time |
| Attention | a deterministic list from recorded state: `blocked` or `waiting_review` tasks, failed or queued messages, orphaned reservations whose owner terminated, and write conflicts; never keyword judgment of whether the user was asked |
| Delivery facts (optional) | branch, HEAD, ahead/behind, dirty and untracked counts from a read-only provider; missing or unknown shows `unknown` and never `clean`; the overview never commits or pushes |

### Bounds and refresh

- Results use stable ordering, bounded pages, truncation, and a cursor. The default includes active items and recent completed items.
- An optional `since` cursor returns only changes. When a reliable difference cannot be computed, the call returns a full snapshot with a reset marker.
- The call is non-blocking, wakes no session, and polls nothing.
- A completion notice is the event entry: after a task-bound notice the dispatcher refreshes the overview instead of inferring from the notice alone. The implementation sets `completionNotice` to `task-bound` by default in the shipped profile (open point (e), user-confirmed); the existing `noticeMaxPerTask` and `noticeTtlMs` bound notices, and completion-notice noise still needs observation.

### Relationship to `.dsh` workspace indexes and workspace records

The `.dsh` workspace index and workspace records are persistent disk state; `workspace_overview` is a read-only runtime projection and neither reads nor maintains them.

- `workspace_index` maintains `.dsh/projects/index.md` (the global project index), `.dsh/projects/<name>/structure.md` (the current workspace structure snapshot), and the AGENTS.md pointer block. They form the persistent on-disk project map and convention index, refreshed explicitly on demand through `status`, `check`, and `refresh`, and answer “where is something, what is the structure, what conventions apply”.
- `workspace_records` manages `.dsh/projects/terms.md`, `decisions.md`, `state.md`, and `outputs.md`, the persistent project records and terminology source of truth with their projections. They answer “what are the project terms, recorded decisions, recorded state, and artifacts”.
- `workspace_overview` does not read, redraw, or write these files and is not a replacement for them. It is a read-only, ephemeral, on-demand projection from active stores of runtime state: active sessions, open tasks, messages, write reservations, attention items, and optional delivery facts. It answers “who is running now, who holds a write reservation, what is blocked, what awaits review”. It persists nothing, enters no memory, performs no summarization or model call, and takes workspace id, title, and root from the registry without directory structure or project conventions. `.dsh` index content is not moved into the overview.

| Question | Entry point | Source |
|---|---|---|
| Where is a file, what is the structure, what conventions apply? | `workspace_index` | `.dsh/projects/index.md`, `.dsh/projects/<name>/structure.md`, the AGENTS.md pointer block |
| What are the project terms, recorded decisions, state, and artifacts? | `workspace_records` | `.dsh/projects/terms.md`, `decisions.md`, `state.md`, `outputs.md` |
| Who is running, who holds the write reservation, what is blocked or awaiting review? | `workspace_overview` | Active stores projected on demand; no `.dsh` index or record file |

For example, an unpushed commit or a dirty worktree is not a static index fact and does not come from `workspace_index`: the overview's optional delivery facts come only from a read-only provider, and a missing or unknown value shows `unknown`.

## 5. Dispatch and supervision discipline

These rules are static prompt text. They add no per-turn session state and preserve the cacheable prompt prefix.

- Before dispatch, call the overview. Before answering “what is running” or “what is missing”, call the overview; do not guess from memory.
- Declare read-only and write dispatch explicitly. Acquire reservations before delivery. On conflict, do not start another writer; report the holder and choose waiting, stopping, or asking the user.
- After a report or a completion notice, refresh the overview, update the task, and then decide the next step. An executor receipt is evidence, not proof that overall delivery is complete.
- Before announcing completion, the super agent checks the user's long-term delivery requirements, such as commits pushed and a clean worktree, using the overview's delivery facts.
- Respect workspace instructions and recorded decisions; do not repeat retired rules. After a dispatch or a question, end the turn; do not sleep or poll for a message.

## 6. Relation to existing mechanisms

- The existing per-call write lease remains the last lock for each write tool call, with turn end and session disposal as fallbacks; the new reservation is a longer task-level front check. A write tool checks the reservation first, then the lease. See [Workspace write lease](../workspace-write-lease.md).
- Task ownership stays with `workspace_tasks`; the overview is a read-only projection.
- Message delivery stays with `workspace_message`; its status, retry, edit, and retract behavior is unchanged.
- Completion notices reuse the existing design and its caps; only the default switch value changed, as user-confirmed in open point (e).
- Dispatch state is not written into memory; the memory scoping rules stay unchanged. See [Memory scoping](../memory-scoping.md).
- Retired intent cards do not return, and no confirmation chain is added.
- The prompt cache and the no per-turn injection principle stay unchanged; the overview is called on demand.
- The 2026-12-24 v4.5 audit line “No longer adopted: do not lower mandatory mutex/ordering constraints into the executor; keep the prompt discipline and completion-notice behavior (no concrete need)” ([Plugin atomic-action audit](plugin-atomic-action-audit.md)) keeps its status: the user reply on 2026-12-25, “现状就挺好”, leaves that audit status as it is. This design does not treat that decision as reopened and does not expand lowering other prompt collaboration or ordering rules into the executor. The confirmed dispatch-level write reservation and the (a) and (b) decisions are the scope the user confirmed for implementation under this design and are not generalized to other rules; other collaboration and ordering rules remain in prompts and tool semantics.

## 7. Open-point decisions

The user replied on 2026-12-25: “a 可以 b 可以 c 可以…… d 可以 e 可以 f 可以 g 现状就挺好”. Items (a)–(f) are user-confirmed as recommended; (g) keeps the 2026-12-24 audit status. No product decision remains pending. The implementation is present in source and `origin/cli-desktop`; final isolated-scenario replay and completion-notice noise observation are validation work that requires authorization, not open product decisions (section 8).

- (a) User-confirmed: access is explicit, with no default for `read` or `write`; a missing value is a call error.
- (b) User-confirmed: write tools in a read-only dispatched session are refused with `WORKSPACE_DISPATCH_READ_ONLY`.
- (c) User-confirmed: the overview entry is a new `workspace_overview`; the alternative is an `overview` action on `workspace_sessions`. The super agent sees all registered workspaces, and other agents see their own workspace.
- (d) User-confirmed: the first version includes delivery facts when the read-only provider is available; missing or unknown shows `unknown`.
- (e) User-confirmed: enable task-bound completion notices by default in the shipped profile, respecting the existing `noticeMaxPerTask` and `noticeTtlMs` caps and watching noise.
- (f) User-confirmed: v1 uses one workspace-root scope; per-checkout scope comes later.
- (g) Kept as is per the user reply “现状就挺好”: the 2026-12-24 v4.5 audit status stands (do not adopt lowering mandatory mutex/ordering constraints into the executor). This design does not treat that decision as reopened and does not expand lowering other prompt collaboration or ordering rules into the executor. The confirmed dispatch-level write reservation and the (a) and (b) decisions are the scope the user confirmed for implementation under this design and are not generalized to other rules.

## 8. Verification status and remaining validation

The source implementation has offline test coverage for explicit read/write declarations on `run`, `start`, `append`, and `prompt`; workspace-root write reservation, conflict refusal, and generation fencing; read-only bindings; task and turn lifecycle and stale reclamation; the read-only `workspace_overview` with deterministic attention, paging, `since`/reset, and Git delivery facts; the default task-bound completion-notice binding; and the static supervision prompt. This documentation sync did not rerun those tests.

Final validation remains unfinished and requires authorization: replay the isolated scenarios and observe completion-notice noise. These runs have not been executed, and passing is not claimed. The final validation covers these behaviours:

- Two write dispatches to the same workspace root: the second fails before delivery with `WORKSPACE_WRITE_RESERVED` and holder facts; it sends no first message and changes no session or task state.
- A read-only dispatch runs in parallel with a write holder, takes no reservation, and does not block; its write-class tools are refused with `WORKSPACE_DISPATCH_READ_ONLY`.
- Lifecycle: a task reservation is held in `pending`, `in_progress`, `waiting_review`, and `blocked`, and released on `done` or `cancelled`; `stop`, `abort`, `archive`, and `delete` release it; a taskless write dispatch releases at the end of the consuming turn; an idle turn does not release a task reservation; handover cannot acquire the task reservation before the old holder releases or is stopped.
- A session without a reservation is refused while any reservation exists on the root and cannot evict the holder; with no reservation the existing per-call lease behavior is unchanged; control-plane exempt tools remain writable.
- Existing lease integration: the reservation is checked before the lease; a write holder still serializes per-call writes through the lease; behavior with no reservation matches today.
- Overview: read-only with byte-identical stores, deterministic ordering, bounded paging and truncation cursors, super and non-super scope, `since` and reset behavior, attention rules, no model calls, and an unchanged prompt prefix.
- Completion notices: a task-bound notice wakes an idle dispatcher and is handled after the current turn for a running dispatcher; duplicates and notice-triggered turns do not wake again; terminal tasks and existing replies suppress notices; per-task caps and expiry apply; `off` restores current behavior.
- Crash and restart: stale or orphaned reservations are reclaimed; an old holder's next write is refused; one-workspace, non-blocking acquisition has no deadlock.
- Isolation replay: replay “a second writer for the same repository is blocked by the overview and the reservation” and “delivery facts such as pushed commits and a clean worktree are checked against the user's rule before announcing completion”.
- Documentation gates: `verify-translation-pairing`, `verify-md-wrap`, `verify-md-links`, `verify-doc-budgets` when applicable, and `git diff --check`.

This documentation sync changes no code and ran only documentation checks; it did not rerun product tests or rebuild or reinstall the application.
