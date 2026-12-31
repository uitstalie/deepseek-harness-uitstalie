# something bite me plugin design

English | [中文](something-bite-me-design.zh.md)

Status: design decided, awaiting implementation; the plugin is not implemented and no product code changes apply. | 2026-12-31 | Source: the user asked for a record of conflicts, ambiguities, overthinking, accidental findings, and blockers encountered by the agent during execution. The review receipt is `.dsh/scratch/2026-12-31-something-bite-me-design-review.md`; the user has decided items C1–C9 in that receipt, and implementation follows this document. The user later decided that no query or export interface is built and that an AI-callable read-only export tool `bite_export` is added.

## Purpose

Give the agent a dedicated recording tool to write down explicitly the conflicts, ambiguities, overthinking, accidental findings, and blockers it encounters during execution, together with how it decided at the time. The goal is to expose problems and assumptions, not to let a vague understanding pass as a settled conclusion, and not to let temporary decisions disappear into the process. The tool only records; it does not replace decisions, repair automatically, or block execution.

## Plugin form and naming

The design uses the plugin display name `something bite me` and takes the form of a self-developed, removable bundle that is preinstalled in the product and installed by default on Web and Desktop.

- Feature package: `@deepseek-ai/dsh-tool-bite-report`, directory `packages/uitstalie/tool-bite-report/`, plugin row id `tool-bite-report`; it registers one contribution through `ctx.dafeiyu.register` with `minRole: 'subagent'` so root agents and subagents both receive `bite_report` and `bite_export`; both tool definitions declare `lease: 'exempt'` because reads and writes are outside the checkout.
- Client reminder package: `@deepseek-ai/dsh-client-ui-bite-report`, directory `packages/uitstalie/ui-bite-report/`, plugin row id `ui-bite-report`; it runs only in the Web/Desktop client and owns the user-visible reminder shown at turn end.
- Bundle package: `@deepseek-ai/dsh-uitstalie-bite-report`, directory `packages/uitstalie/bite-report-bundle/`; `dsh.bundle.patch` inserts the `tool-bite-report` and `ui-bite-report` rows, `dsh.bundle.requires` declares only a dependency on `@deepseek-ai/dsh-uitstalie-fwk-core`, and `dependencies` and `bundledDependencies` carry the two feature packages above.
- Data directory name: `tool-bite-report`, the feature package name without the `@deepseek-ai/dsh-` prefix, matching the package name.
- No plugin settings page and no query or export interface; the bundle provides only the two model tools `bite_report` and `bite_export`, the turn-end reminder, and plugin display metadata. To view or export feedback records, the user asks the AI to call `bite_export`.
- Chinese and English interface text and the other shipped locales follow the repository standard: the bundle's `locale/` provides metadata for `en`, `zh`, `ja`, `es`, `fr`, `de`, `ru`, and `pt`; reminder copy lives in the client package's localization dictionaries; the model-facing tool description is English, and the plugin display title is sentence-case `Something bite me`.

## Tools

- Tool names: `bite_report` (recording) and `bite_export` (read-only export), both registered in the same `ctx.dafeiyu.register` contribution of `@deepseek-ai/dsh-tool-bite-report` with `minRole: 'subagent'`; both declare `lease: 'exempt'`.
- One `bite_report` call records one problem; records are written to the global SQLite database, with location, fields, and table structure in "Storage".
- Only the model calls `bite_report` voluntarily: there is no mandatory recording, no interception of other tools, and no missed-record check; not recording is not a failure.
- `bite_export` is defined in "Export tool".

## Five record categories and identifiers

| Machine enum `kind` | Chinese label | English label | Record content |
|---|---|---|---|
| `conflict` | 冲突 | conflict | While doing what, which two documents, rules, or decisions conflict and where, and what is done for now. |
| `unknown` | 模糊点 | unknown | At which concrete step a rule or piece of information is ambiguous, and what is decided for now. |
| `overthinking` | 过度思考 | overthinking | For what reason the agent thought repeatedly, and what it finally decided. |
| `accident_finding` | 意外发现 | accident finding | While doing what, a new situation was found inconsistent with the original assumption, and what is decided now. |
| `block` | 阻塞 | block | While doing what, it hit a blocker, where it is stuck, and what is done for now. |

Machine enums use English underscore identifiers: `overthninking` is corrected to `overthinking`, and the machine identifier of `accident finding` is `accident_finding`. Display labels are separate from machine enums and come from each locale; display uses `<locale label>：<detail>` with a fixed full-width colon, and callers pass only the enum and the explanation rather than assembling the prefix themselves.

## Calling convention and tool schema

Input is expressed as structured fields:

| Parameter | Type | Required | Rule |
|---|---|---|---|
| `kind` | string, one of the five enums | yes | Only `conflict`, `unknown`, `overthinking`, `accident_finding`, and `block` are accepted. |
| `detail` | string | yes | Trim leading and trailing whitespace first, then require non-empty; store the trimmed text without translation or rewriting; at most 16384 UTF-8 bytes. |
| `evidence` | string | no | Plain-text evidence or references such as file paths, line numbers, or commit ids; no structured reference fields; blank after trim is treated as omitted; at most 8192 UTF-8 bytes. |

On success `execute` returns a canonical JSON value constrained by `output.schema`: `{ "status": "recorded", "id": <integer>, "createdAt": "<ISO 8601 UTC time>", "path": "<resolved absolute database file path>" }`. `output.render` produces one model-facing hint line such as `Recorded bite report #<id> (<kind>).`; snapshots pin the literal text. `status` has only the success value `recorded`; failures never return a success value such as `status: failed`.

Every failure throws and is returned as a tool failure per repository tool rules, never wrapped as success:

- Missing arguments, a `kind` outside the enum, a `detail` that is blank after trim or too large, or an oversized `evidence`: throw `ToolArgsError` with code `INVALID_ARGS`; write no record.
- No calling session (`exec.agent` missing): throw `BiteReportError` with code `BITE_REPORT_SESSION_MISSING`.
- The database write cannot acquire the write lock within the busy timeout: throw `BiteReportError` with code `BITE_REPORT_STORAGE_BUSY`.
- Directory creation, database open, incompatible schema version or corruption, permission, disk, or write failure: throw `BiteReportError` with code `BITE_REPORT_STORAGE_FAILED`; the message keeps the cause; never delete or overwrite an existing database.
- `exec.signal` is already aborted before writing: propagate `AbortError` per repository convention and write no record.

A tool failure is returned to the model only as the failure of that call; it does not abort the main task or the current turn and does not roll back other successful records. A successful insert and a failure result correspond one to one.

## Export tool

`bite_export` lets the AI export feedback records directly in the conversation for display or handover to the user; it provides no interface, writes no export file, and returns only canonical JSON and model-visible text.

- Ownership and permissions: it belongs to the same `@deepseek-ai/dsh-tool-bite-report` feature package and the same `ctx.dafeiyu.register` contribution as `bite_report`, with `minRole: 'subagent'`, so root agents and subagents can call it; the tool definition declares `lease: 'exempt'`. The bundle still inserts only the `tool-bite-report` and `ui-bite-report` rows and adds no package or plugin row.
- Data source: it opens the same global SQLite database written by `bite_report` in read-only mode (same path resolution and `busyTimeoutMs`); it queries only the `bite_reports` table, does not read the Session log, does not assemble content from other sources, and adds no fact source.
- Read-only constraint: it opens an existing database with a read-only connection (`DatabaseSync` read-only option); it creates no file or directory, writes no table, changes no `PRAGMA`, creates no schema, runs no migration, deletes no record, and writes no file; it also triggers no reminder. When the database file does not exist, it returns a successful empty result as "no records yet" and creates no database.
- Concurrency: each call briefly opens a read-only connection, sets `busy_timeout`, executes one query with filters and `ORDER BY id ASC LIMIT limit + 1`, and then closes the connection; it holds no connection across calls and acquires no write lock. A database still busy after `busyTimeoutMs` is handled as a read failure.

Parameters:

| Parameter | Type | Required | Rule |
|---|---|---|---|
| `kind` | string, one of the five enums | no | Return only records of that `kind`; omit to return every category. |
| `session` | string | no | Return only records whose `session` equals this value exactly; blank after trim is an argument error. |
| `since` | string, ISO 8601 time with a time zone | no | Return only records whose `created_at` is not earlier than that instant (inclusive), compared after normalization to UTC. |
| `until` | string, ISO 8601 time with a time zone | no | Return only records whose `created_at` is not later than that instant (inclusive), compared after normalization to UTC. |
| `after_id` | integer | no | Return only records whose `id` is greater than this value; a non-negative safe integer, defaulting to starting after 0. |
| `limit` | integer | no | Page size from 1 to 100; defaults to 50. |

Records are ordered by `id` ascending, the append order. Multiple filters intersect; `since` later than `until` throws `INVALID_ARGS`. Missing arguments or type errors are rejected by tool schema validation; a `kind` outside the enum, a blank `session`, a `since` or `until` that is not a valid ISO 8601 time with a time zone, `since` later than `until`, an `after_id` that is not a non-negative safe integer, or a `limit` that is not an integer from 1 to 100 throws `ToolArgsError` with code `INVALID_ARGS` without opening the database.

On success `execute` returns a canonical JSON value constrained by `output.schema`:

```json
{
  "status": "exported",
  "path": "<resolved absolute database file path>",
  "count": 1,
  "has_more": false,
  "next_after_id": null,
  "records": [
    {
      "id": 1,
      "created_at": "2026-12-31T10:00:00.000Z",
      "session": "<session id>",
      "workspace": "<workspace id or no_workspace>",
      "kind": "conflict",
      "detail": "<original explanation text>",
      "evidence": "<original evidence text or null>",
      "schema_version": 1
    }
  ]
}
```

- Every element of `records` always contains `id`, `created_at`, `session`, `workspace`, `kind`, `detail`, `evidence`, and `schema_version`, matching the database fields one to one without translation, rewriting, or truncation; `evidence` is `null` when none was recorded.
- `count` is the number of records on this page; the query fetches one extra row to determine `has_more`. When `has_more` is `true`, `next_after_id` is the `id` of the last record on the page and the caller passes it as `after_id` for the next page; otherwise `has_more` is `false` and `next_after_id` is `null`. Newly written records have larger `id` values, so records inserted during pagination cause neither duplicates nor missed existing records.
- Empty database, missing database file, or no records matching the filters: return a successful value with `status` `exported`, an empty `records` array, `count` 0, `has_more` `false`, and `next_after_id` `null`; create no database, file, or directory. `status` has only the success value `exported`; failures never return a success value.
- `output.render` produces multi-line text the AI can show or hand to the user directly: a summary line (returned count, whether another page exists, and the next page's `after_id`) and the database path, then labeled original values for every field of each record, stating that no evidence exists when `evidence` is `null`; with no records it outputs one no-records line. Snapshots pin the literal model-visible text.

Every failure throws and is never wrapped as success:

- Argument validation failure: throw `ToolArgsError` with code `INVALID_ARGS` without reading the database.
- The read waits for a lock longer than `busyTimeoutMs`: throw `BiteExportError` with code `BITE_EXPORT_STORAGE_BUSY`.
- The database file exists but opening fails, it is not this plugin's database (`application_id` mismatch or missing `bite_reports` table), `user_version` is not supported by the current build, or corruption, permission, or read failure occurs: throw `BiteExportError` with code `BITE_EXPORT_STORAGE_FAILED` and keep the cause in the message; do not modify, migrate, delete, or recreate the database.
- `exec.signal` is already aborted before or during the read: propagate `AbortError` per repository convention, return no partial result, and write nothing.
- `bite_export` needs no calling-session attribution; a missing `exec.agent` is not an error.

An export failure is returned to the model only as the failure of that call; it does not abort the main task or the current turn; an export changes no record and does not affect later `bite_report` writes or reminders.

## Record content

- `conflict`: while doing what, which two documents, rules, or decisions conflict and where, and what is done for now.
- `unknown`: at which concrete step a rule or piece of information is ambiguous, and what is decided for now.
- `overthinking`: for what reason the agent thought repeatedly, and what it finally decided.
- `accident_finding`: while doing what, a new situation was found inconsistent with the original assumption, and what is decided now.
- `block`: while doing what, it hit a blocker, where it is stuck, and what is done for now.

## Storage

- Record location: `dshPath('data', 'tool-bite-report', 'bite-reports.sqlite')` resolves it; the default is `~/.dsh/data/tool-bite-report/bite-reports.sqlite`, and on the current account `C:\Users\TS\.dsh\data\tool-bite-report\bite-reports.sqlite`. The category is `data` because the records are feedback the user exports and views, and losing them loses user content; `temp` is no longer used and `.dsh/temp` is no longer written. Documents spell the symbolic path; the machine example is illustrative only, and implementation must not hardcode an account path and must honor the `$DSH_HOME` override.
- Database engine: Node's built-in `node:sqlite` `DatabaseSync` with one dedicated SQLite database file; no external dependency. Opening the database enables `PRAGMA journal_mode=WAL`. The plugin Config provides `busyTimeoutMs` (positive integer milliseconds, default 5000) for `PRAGMA busy_timeout`, changeable from `cordis.yml`; there is no settings page.
- Authoritative source: the global SQLite database is the sole authoritative feedback record. The Session log naturally contains tool call and result events (including content `bite_export` returns to the model), but the plugin does not treat the Session log as a second feedback fact source and does not read, export, or count feedback content from it; export queries only the SQLite database, reminder triggering only checks whether the turn had a successful `bite_report` call and reads no feedback content, and the reminder itself is purely visual content that never enters the Session log.

## Database structure and fields

The table is `bite_reports` with initial `SCHEMA_VERSION = 1` and the following structure:

```sql
CREATE TABLE bite_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  session TEXT NOT NULL,
  workspace TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('conflict', 'unknown', 'overthinking', 'accident_finding', 'block')),
  detail TEXT NOT NULL CHECK (length(trim(detail)) > 0),
  evidence TEXT,
  schema_version INTEGER NOT NULL
);
CREATE INDEX bite_reports_created_at ON bite_reports (created_at);
CREATE INDEX bite_reports_session ON bite_reports (session);
```

Fields: `id` is the auto-increment integer primary key returned to the model and retained forever with the record; `created_at` is the UTC ISO 8601 time at write; `session` is the calling session id (root or subagent, each with its own id); `workspace` is the workspace id, or the literal `no_workspace` when unavailable; `kind` is the five-value machine enum; `detail` is the trimmed explanation text; `evidence` is optional trimmed plain text, NULL when omitted or blank; `schema_version` is the database `SCHEMA_VERSION` at the time the row was written. The database file also stores a fixed application id in `PRAGMA application_id` and keeps `SCHEMA_VERSION` in `PRAGMA user_version`.

Each `bite_report` call appends one row; `id` and `created_at` come from the same insert.

## Workspace and session attribution

- `session` takes `String(exec.agent.session.id)`; subagents can call the tool normally and record their own session id.
- Workspace is resolved through the optional `workspaceRegistry` service (read with `ctx.get('workspaceRegistry')`): first the workspace whose `sessionIds` contains the current session id, otherwise a registered workspace whose main directory matches the canonical session `cwd`; when the service is not mounted, no workspace matches, or the path cannot be resolved, write `no_workspace` without an error and never fail the record because workspace resolution failed.

## Concurrency, migration, and retention

- Concurrency and atomicity: each call briefly opens a connection, ensures the directory and schema, executes one `INSERT` in a `BEGIN IMMEDIATE` transaction, commits, and closes the connection; same-process calls serialize through the synchronous driver, and cross-session or cross-process writes serialize through SQLite's write lock. Waiting longer than `busyTimeoutMs` throws `BITE_REPORT_STORAGE_BUSY` and writes no partial record; a failed transaction rolls back. `node:sqlite` synchronous writes briefly block the event loop; this tool is called infrequently and accepts that cost. Connections are not held across calls, so plugin unload or HMR leaves no live handle.
- Migration: opening reads `PRAGMA user_version`. Version 0 creates the v1 table and indexes in a transaction, writes `application_id`, and sets `user_version = 1`; a version below `SCHEMA_VERSION` migrates step by step in version order inside a transaction, and failure rolls back and throws `BITE_REPORT_STORAGE_FAILED` without leaving a half-migrated database; a version above the current build's `SCHEMA_VERSION` or a mismatched `application_id` refuses to open and reports an error without downgrading, deleting, or recreating. Migrations move only forward and `SCHEMA_VERSION` increases monotonically.
- Directory and file: create the parent directory when missing; if the path is occupied by a directory, the database is corrupt, or opening fails, fail directly without overwriting the existing file.
- Retention and cleanup: all records are kept forever by default, with no expiry time and no automatic deletion or pruning. The bundle declares `data/tool-bite-report` as an optional uninstall cleanup item in `dsh.bundle.cleanup`, kept by default and deleted only when the user explicitly selects it in the uninstall cleanup plan; the running plugin never cleans it. The database grows with records; if retention or automatic cleanup is later needed, it requires a separate design and user consent plus an export policy.

## Reminders

- Trigger condition: the client reminder package reads the session's raw event feed and checks at `turn/end` whether the turn contains at least one successful `bite_report` call (direct calls by `tool/call` with the matching successful `tool/result`; PTC nested calls by a `tool/ptc-dispatch` whose `name === 'bite_report'` and `isError === false`); it reminds when present and stays silent otherwise. A successful `bite_export` call does not trigger a reminder.
- Frequency: at most one reminder per turn containing successful records; multiple records in one turn merge into one reminder that shows the successful count; turns without a successful record get no reminder; historical replay neither backfills nor resends; reminder state is not persisted, not written to the database, and not written to the Session log (purely visual content does not enter the session log).
- User-visible surface: the Web/Desktop client shows an in-window toast in `shell.overlay` using the shared `Toast` primitive; it adds no system desktop notification category and does not reuse the existing four desktop notification categories. Headless or SDK hosts without the client UI show no toast.
- Copy and locale: toast copy is owned by the client package's localization dictionaries and uses the `{count}` placeholder; English uses sentence case and the other shipped locales are provided as well. The copy tells the user they can ask the AI to export the feedback records for viewing; it no longer includes the database path or directs the user to SQLite tools or a database viewer.
- The reminder only tells the user they can ask the AI to export the records for viewing; there is no query or export button or interface, and the reminder itself does not display exported content.

## Preinstallation and default installation

- Add the bundle directory, package name, and its two bundled dependencies to `PLUGIN_BUNDLES` in `scripts/build-plugin-packages.ts`; the build packs the bundle and its internal packages into tarballs under `apps/cli/plugin-packages/` and writes the `bundled-plugins.json` descriptor (`name`, `version`, `file`, `bytes`, `integrity`, and display metadata read from the bundle locale); Desktop packaging copies `plugin-packages/` into the artifact.
- Add `@deepseek-ai/dsh-uitstalie-bite-report` to `DEFAULT_BUNDLED_PLUGINS.web` and `.desktop` in `packages/util/bundled-plugins/src/index.ts`; the existing `ensureDefaultBundledPlugins` handles first install, upgrade with the DSH version, records `.dsh-bundled-plugins.json`, preserves explicit user removal, and installs FWK core first per `dsh.bundle.requires`.
- The self-developed bundle's `package.json` carries `dsh.bundle.patch`, `dsh.bundle.requires`, `dsh.bundle.cleanup`, `icon.svg`, `locale/*.json` exports, and `files`; `cordis.patch.yml` inserts only the tool row and the client reminder row.

## Implementation file scope

This change updates only design documents and implements none of the following code; the scope below is for a later implementation dispatch:

- New feature package `packages/uitstalie/tool-bite-report/`: `package.json`, `tsconfig.json`, `src/index.ts`, `src/types.ts`, `src/store.ts`, `bite_report` and `bite_export` tool and error definitions, the `bite_export` read-only query implementation, `README.md` and `README.zh.md`, and `tests/` (including tool schema and failure codes, export argument validation, empty database and missing file, read-only behavior that creates no database and changes no database, filters and pagination, database schema, migration and concurrency, a real-composition test, and model-visible text snapshots).
- New client package `packages/uitstalie/ui-bite-report/`: `package.json` (with `dsh.client`), `tsconfig.json`, `tsdown.config.ts`, `src/index.ts`, `src/client/`, localization dictionaries (reminder copy directs the user to ask the AI to export), `README.md` and `README.zh.md`, and `tests/`.
- New bundle package `packages/uitstalie/bite-report-bundle/`: `package.json`, `cordis.patch.yml`, `icon.svg`, `locale/{en,zh,ja,es,fr,de,ru,pt}.json`, `src/index.ts`, `tests/`, and README pair and sidecar.
- Wiring and preinstallation: `scripts/build-plugin-packages.ts`, `packages/util/bundled-plugins/src/index.ts` and their test snapshots; register the new packages in `packages/uitstalie/README.md`, `README.zh.md`, and the sidecar; update generated catalogs and snapshots through the repository build scripts.
- Check that the default Web/Desktop preset tool faces do not hide `bite_report` and `bite_export`; if they do, keep them explicitly in the affected presets and documents.

## Remaining open items

- Future UI direction: add a something bite me entry above "More" in the sidebar to display feedback records (confirmed by the user on 2026-12-31, to be considered later). Currently there is still no query or export interface and only the AI-callable export tool `bite_export` is provided; the entry is a possible future direction.
- Exact wording of reminder copy in locales other than Chinese and English and the concrete bundle icon artwork: determined during implementation per locale and self-developed bundle icon rules, without changing the trigger, frequency, or ownership fixed here.
- Concrete migration SQL for a future `SCHEMA_VERSION` above 1, and whether read-only export reads an old database before migration: decided by that future version; this document fixes only the v1 schema, version detection, export performing no migration, and migration direction.

## Current decision

The user's latest decision: no interface is needed for now; only an AI-callable export tool is provided. This design locks the decisions above as a v4.5 design document and awaits an implementation dispatch; this document explicitly builds no query or export interface, lets `bite_export` have the AI export feedback records to the user, and updates the reminder to direct the user to ask the AI to export. This change commits only design documents and index updates, implements no plugin, changes no product code, installs nothing, and pushes nothing.
