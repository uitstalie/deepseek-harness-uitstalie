---
description: "The SQLite FTS5 full-text search backend for session history, for deployments and maintainers choosing, configuring, or debugging full-text search over the query service."
kind: "package-reference"
---

# @deepseek-ai/dsh-session-query-sqlite

English | [中文](README.zh.md)

## Summary

Use this package to add ranked SQLite FTS5 search across session history, across sessions or within one session, with cursor pagination. It indexes live and persisted history in a separate derived database, so searches never modify the session-persistence store; exact reads, filters, and traces stay available through the same query API. Search is opt-in; configure `openAt` to open the index at startup, on first search, or never. The durable index survives restarts, and `indexAt: startup` builds missing rows in the background while searches report progress. The plugin's own `openAt` and `indexAt` configuration is the only owner of opening the index and scheduling its background build. Results match tokens and phrases, not arbitrary substrings. <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 记录落盘索引与后台建库 -->

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount this package when a composition needs ranked full-text search over session history — for example the Web content search or `/resume` prior-work retrieval. The common path is explicit: mount the plugin, give it a dedicated database path, and call `ctx.sessionQuery.searchSessions` or `searchEvents` from code.

### When to choose it

Choose it when you want full-text recall over prior sessions with ranking and paging. Choose it together with `dsh-session-query` and the session service; a persistence backend is optional but recommended so persisted history is searchable after restarts. Avoid pointing `path` at the session-persistence database — this package owns a separate derived index.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-session-store'
- name: '@deepseek-ai/dsh-session-query-sqlite'
  config:
    path: /absolute/path/to/session-search.db
```

| Field | Default | Meaning |
|---|---|---|
| `path` | required | Dedicated derived-index SQLite path, or `:memory:`; missing paths are created owner-only on POSIX |
| `openAt` | `startup` | `startup` opens at activation; `first-search` defers the SQLite module until the first search; `never` disables full-text search while inherited reads stay available |
| `indexAt` | `first-search` | When the first full reconciliation runs: `startup` builds in the background without a caller signal and refuses searches with `SESSION_QUERY_INDEX_NOT_READY` until ready; `first-search` keeps that build inside the first search call |
| `journalMode` | `wal` | `wal`, `delete`, `truncate`, or `persist` |
| `defaultLimit` | `20` | Page size when a request omits `limit` |
| `maxLimit` | `100` | Largest accepted request page size |
| `snippetChars` | `240` | Maximum snippet length in Unicode code points |
| `readWindowMax` | `50` | Maximum `before`/`after` raw events for the inherited `readEvent()` |
| `persistedReadConcurrency` | `4` | Concurrent persisted-log reads for inherited batch reads |
| `preparedSessionCacheSize` | `5` | Cold prepared-Session observations the inherited `observeSession` reader retains for reuse |
| `preparedSessionCacheBytes` | `33554432` | Estimated retained bytes of unpinned cold observations; `0` disables retention |
<!-- uitstalie-deepseek-flash, 2026/12/05, P26, 上表新增 indexAt 行 -->

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-session-query-sqlite) is the exhaustive source for every accepted field and its JSDoc.

### Search behavior

`searchSessions` searches the whole corpus and groups results by each session's strongest matching event; `searchEvents` searches one logical session. When one stored session cannot be observed (for example a damaged log or a refused historical migration), that session is skipped, any index row it already has is kept, and the page carries a `warnings` entry naming the session and the failure; the rest of the corpus remains searchable. Queries are literal phrases: they are trimmed and whitespace-normalized, and FTS5 syntax such as quotes, `OR`, `NEAR`, and `*` is treated as data, never as executable query syntax. Metadata filters (session id, cwd, created-at, parent, availability, event seq/time/type/surface) narrow results before ranking. All `current`, `shadowed`, and `log-only` events are searchable by default; pass a surface filter to narrow.

Ranking is deterministic: more actual FTS5 highlighted-match spans first, then shorter documents, with event time, session id, and seq breaking ties. Results carry plain-text snippets bounded by `snippetChars` Unicode code points, with no provider-specific numeric score. Pages continue through an opaque `SessionSearchCursor` bound to the exact normalized request; a cursor becomes stale when its relevant corpus changes (`SESSION_QUERY_STALE_CURSOR`), and a within-session cursor survives changes to unrelated sessions while a cross-session cursor does not.

The `unicode61` tokenizer matches tokens and phrases, not arbitrary substrings: `AI` does not match the token `BRAID`. Use `ctx.sessionQuery.filterEvents()` with a `text` clause when a literal whitespace-flexible substring scan is required.

### When to defer or disable search

With `openAt: first-search`, the service activates without importing `node:sqlite` or opening the index, deferring SQLite's experimental warning until the first actual search; an invalid database fails that first search instead of service activation. With `openAt: never`, full-text search is off for the deployment: `searchSessions` and `searchEvents` fail with `SESSION_QUERY_SEARCH_DISABLED` before any request normalization, while every inherited exact read, filter, and trace keeps working. Requests that exceed the compiled-predicate budget (14 combined predicates across sessions, 13 within a session) or SQLite's portable 32,766-binding limit fail with `SESSION_QUERY_INVALID_FILTER` before statement preparation.

`indexAt: startup` requires `openAt: startup`. The service opens the index during activation and reconciles the corpus in the background without any caller's cancellation signal: full-text calls fail fast with `SESSION_QUERY_INDEX_NOT_READY` (progress and index path in the message) until the first reconciliation commits, then run normally. `indexAt: first-search` keeps the original contract — the first search builds the index and owns that build's cancellation. `searchIndexStatus()` reports `ready`, `building` (phase, indexed and total sessions, path), `failed` (reason and path), or `disabled`, so consumers can tell "no matches" apart from "not searchable yet". <!-- uitstalie-deepseek-flash, 2026/12/05, P26, indexAt 与未就绪契约 -->

`searchAvailability()` reports the same policy without attempting a search: `openAt: never` returns `{ available: false }` with the configured reason, and every other mode reports availability.

### Failures and recovery

Typed `SessionQueryError` failures carry stable codes: `SESSION_QUERY_SEARCH_DISABLED` when search is configured off; `SESSION_QUERY_INDEX_NOT_READY` while the startup build runs; `SESSION_QUERY_INDEX_FAILED` when the index cannot open or reconcile, including a failed startup build whose status names the reason and path; `SESSION_QUERY_SESSION_NOT_FOUND` when a search target is absent; `SESSION_QUERY_STALE_CURSOR` when the corpus changed between pages — retry the complete search call; and `SESSION_QUERY_INVALID_CURSOR` for a cursor that does not belong to this request. Cancellation is honored between synchronous SQLite calls; a statement already executing on the JavaScript thread cannot be interrupted. <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 新增未就绪错误码 -->

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the backend and points at the code that realizes them; the observable behavior is fully covered in [Use this package](#use-this-package).

### Design philosophy

The backend is built on one separation and three commitments:

- **Derived index, never the source store.** The FTS rows live in a dedicated disposable database; the session-persistence database is never opened here.
- **Live-preferred observation.** One serialized state machine compares persistence snapshot revisions (ignoring sessions this process writes itself), reads only new or changed logs through short-lived read handles, and commits reconciled batches, so a search reflects the newest stable state.
- **Generation-bound cursors.** Every corpus change bumps a generation; cursors carry the generation they were created under and fail stale rather than returning a shifted page.
- **Literal phrases as data.** Caller query text is quoted into one FTS5 phrase so query syntax stays inert, and reserved highlight markers are stripped from documents before indexing.

The design history lives in the [SQLite FTS5 session search note](../../../.agents/notes/archived/feature/2026-07-10-sqlite-session-query-provider.md) and the [unified service decision](../../../.agents/notes/archived/architecture/2026-07-23-unified-session-query-service.md).

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Service: config, openAt lifecycle, serialized reconciliation, query execution, cursors |
| [`src/query.ts`](src/query.ts) | Request normalization, parameterized predicates, snippets, predicate and binding budgets |
| [`src/schema.ts`](src/schema.ts) | Database schema, application-id ownership, in-place reset, owner-only file creation |

### Index lifecycle

Persisted FTS rows live in a dedicated derived database and survive restarts; live sessions use connection-local TEMP tables that shadow the durable base for the same session and reveal it again when the live owner detaches. Both tables retain the exact inherited cut in numeric `seed_length`; reconstructed headers expose only `isSeeded`, while the cut participates in live fingerprints and persisted source revisions. Each reconciliation lists persistence snapshots, compares per-session content tokens with the indexed rows, reads only new or changed logs through a read handle (balancing an interrupted final turn in memory, never writing back), extracts semantic documents, and commits one changed session per transaction with its own generation; the listing is repeated afterwards to prove the stored corpus stayed stable while it was read. Sessions this process owns are excluded from that comparison: their log grows with every append it makes, and the live transaction indexes them from memory instead. A historical artifact is compared by its byte size, because its revision also fingerprints the whole stored corpus and would otherwise move with every foreign append. A writer outside this process that keeps the corpus moving through four passes fails the build with `SESSION_QUERY_PERSISTENCE_FAILED`. Streaming one session per transaction keeps peak memory at the largest stored log and lets an interrupted build resume from the last committed session instead of re-reading the corpus. Repeated queries and unchanged reopens read nothing. Source or transaction failure commits nothing for that session and the next search retries. <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 逐会话流式提交与续建语义 -->

### Schema ownership

The database carries an application id and schema version 8. Opening refuses a file owned by another application or a canonical database, rejects unknown user tables, and only a recognized incompatible derived schema resets in place — so an unrelated or session-persistence database is never touched. On POSIX filesystems, missing directories and database files are created owner-only (`0700` and `0600` before the process umask). Exactly one service in one process owns a derived-index path; generations and TEMP shadow state are connection-owned.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the shared query service to the type-level contract and the design evidence.

- [Session Query subsystem reference](../../../docs/subsystems/session-query.md) — the full type-level contract this backend implements.
- [dsh-session-query](../session-query/README.md) — the service definition: exact reads, filters, and traces this backend inherits.
- [dsh-session-search](../../session-search/session-search/README.md) — the `ctx.sessionSearch` service that the sidebar and the model search tools use for content search.
- [SQLite FTS5 session search](../../../.agents/notes/archived/feature/2026-07-10-sqlite-session-query-provider.md) — search semantics, reconciliation, and the tokenizer decision.
- [JSONL session persistence](../../session/session-persistence-jsonl/README.md) — the authoritative Session store this disposable index observes; keep its root separate from this package's database path.

-----

<a id="model-experience"></a>
## Model Experience

None, as the search backend returns hits only to callers and registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define when this package is a poor fit or needs special operational care. They are current package constraints, not a general SQLite comparison or a task backlog.

- **No caller authorization** — this is a trusted context-wide service; a model tool or UI must enforce its own access policy.
- **Synchronous query execution** — `DatabaseSync` blocks the JavaScript thread during MATCH execution and cannot interrupt a statement already running.
- **Token recall, not arbitrary substrings** — the `unicode61` tokenizer does not match substrings inside a larger token; use `filterEvents()` for literal scans.
- **Single-owner derived index** — one service in one process must own each index path; external writers and multi-process sharing are unsupported.
- **The index is about the size of the compressed session store** — a 441-session / 602 MiB corpus produced 326,351 documents and a 522 MiB index in one local build. FTS5 keeps a second, uncompressed copy of the searchable text (302 MiB measured: tool results 143 MiB, assistant messages 65 MiB, tool calls 59 MiB, user messages 20 MiB) plus postings and per-row metadata (246 MiB). It is accepted because the index is derived and disposable, its size is bounded by the corpus, and re-reading 441 compressed logs per query would cost far more than the index does; a rebuild takes one background pass (about 6.5 minutes for that corpus on this host). If that growth becomes a problem, the measured options in order are: drop or truncate oversized tool-result documents (47% of the indexed text, with a real recall cost), move to a contentless FTS5 table plus a compressed snippet store (loses `highlight()` positions and needs query-time text reads), or prune sessions older than a retention window. None is implemented; measure the document mix before choosing. <!-- uitstalie-deepseek-flash, 2026/12/05, P26, 索引体积的实测判断与收敛方向 -->

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers: open design questions and directions that are not decided. It is explicitly non-authoritative — shipped behavior, limits, and accepted rationale live in the sections above, the package code, and the linked Agent Notes.

#### Future: alternate tokenizers and search providers

The `unicode61` tokenizer choice trades substring recall for index size and two-character token support; the trigram alternative was measured and rejected. Switching tokenizers or adding another search backend would change indexed recall and require its own reconciliation and generation story.

</details>
