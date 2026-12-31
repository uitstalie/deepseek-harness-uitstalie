# something bite me plugin design

English | [中文](something-bite-me-design.zh.md)

Status: design decided, awaiting implementation; the plugin is not implemented and no product code changes apply. | 2026-12-31 | Source: the user asked for a record of conflicts, ambiguities, overthinking, accidental findings, and blockers encountered by the agent during execution. The review receipt is `.dsh/scratch/2026-12-31-something-bite-me-design-review.md`; the user has decided items C1–C9 in that receipt, and implementation follows this document.

## Purpose

Give the agent a dedicated recording tool to write down explicitly the conflicts, ambiguities, overthinking, accidental findings, and blockers it encounters during execution, together with how it decided at the time. The goal is to expose problems and assumptions, not to let a vague understanding pass as a settled conclusion, and not to let temporary decisions disappear into the process. The tool only records; it does not replace decisions, repair automatically, or block execution.

## Plugin form and naming

The design uses the plugin display name `something bite me` and takes the form of a self-developed, removable bundle that is preinstalled in the product and installed by default on Web and Desktop.

- Feature package: `@deepseek-ai/dsh-tool-bite-report`, directory `packages/uitstalie/tool-bite-report/`, plugin row id `tool-bite-report`; it registers one contribution through `ctx.dafeiyu.register` with `minRole: 'subagent'` so root agents and subagents both receive `bite_report`; the tool definition declares `lease: 'exempt'` because records are written outside the checkout.
- Client reminder package: `@deepseek-ai/dsh-client-ui-bite-report`, directory `packages/uitstalie/ui-bite-report/`, plugin row id `ui-bite-report`; it runs only in the Web/Desktop client and owns the user-visible reminder shown at turn end.
- Bundle package: `@deepseek-ai/dsh-uitstalie-bite-report`, directory `packages/uitstalie/bite-report-bundle/`; `dsh.bundle.patch` inserts the `tool-bite-report` and `ui-bite-report` rows, `dsh.bundle.requires` declares only a dependency on `@deepseek-ai/dsh-uitstalie-fwk-core`, and `dependencies` and `bundledDependencies` carry the two feature packages above.
- Data directory name: `tool-bite-report`, the feature package name without the `@deepseek-ai/dsh-` prefix, matching the package name.
- No plugin settings page and no query or export interface; the bundle provides only the tool, the turn-end reminder, and plugin display metadata.
- Chinese and English interface text and the other shipped locales follow the repository standard: the bundle's `locale/` provides metadata for `en`, `zh`, `ja`, `es`, `fr`, `de`, `ru`, and `pt`; reminder copy lives in the client package's localization dictionaries; the model-facing tool description is English, and the plugin display title is sentence-case `Something bite me`.

## Tool

- Tool name: `bite_report`.
- One call records one problem; records are written to the global SQLite database, with location, fields, and table structure in "Storage".
- Only the model calls it voluntarily: there is no mandatory recording, no interception of other tools, and no missed-record check; not recording is not a failure.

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

## Record content

- `conflict`: while doing what, which two documents, rules, or decisions conflict and where, and what is done for now.
- `unknown`: at which concrete step a rule or piece of information is ambiguous, and what is decided for now.
- `overthinking`: for what reason the agent thought repeatedly, and what it finally decided.
- `accident_finding`: while doing what, a new situation was found inconsistent with the original assumption, and what is decided now.
- `block`: while doing what, it hit a blocker, where it is stuck, and what is done for now.

## Storage

- Record location: `dshPath('data', 'tool-bite-report', 'bite-reports.sqlite')` resolves it; the default is `~/.dsh/data/tool-bite-report/bite-reports.sqlite`, and on the current account `C:\Users\TS\.dsh\data\tool-bite-report\bite-reports.sqlite`. The category is `data` because the records are feedback the user exports and views, and losing them loses user content; `temp` is no longer used and `.dsh/temp` is no longer written. Documents spell the symbolic path; the machine example is illustrative only, and implementation must not hardcode an account path and must honor the `$DSH_HOME` override.
- Database engine: Node's built-in `node:sqlite` `DatabaseSync` with one dedicated SQLite database file; no external dependency. Opening the database enables `PRAGMA journal_mode=WAL`. The plugin Config provides `busyTimeoutMs` (positive integer milliseconds, default 5000) for `PRAGMA busy_timeout`, changeable from `cordis.yml`; there is no settings page.
- Authoritative source: the global SQLite database is the sole authoritative feedback record. The Session log naturally contains tool call and result events, but the plugin does not treat the Session log as a second feedback fact source and does not read, export, or count feedback content from it; reminder triggering only checks whether the turn had a successful call and never writes feedback content into the Session log.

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

- Trigger condition: the client reminder package reads the session's raw event feed and checks at `turn/end` whether the turn contains at least one successful `bite_report` call (direct calls by `tool/call` with the matching successful `tool/result`; PTC nested calls by a `tool/ptc-dispatch` whose `name === 'bite_report'` and `isError === false`); it reminds when present and stays silent otherwise.
- Frequency: at most one reminder per turn containing successful records; multiple records in one turn merge into one reminder that shows the successful count; turns without a successful record get no reminder; historical replay neither backfills nor resends; reminder state is not persisted, not written to the database, and not written to the Session log (purely visual content does not enter the session log).
- User-visible surface: the Web/Desktop client shows an in-window toast in `shell.overlay` using the shared `Toast` primitive; it adds no system desktop notification category and does not reuse the existing four desktop notification categories. Headless or SDK hosts without the client UI show no toast.
- Copy and locale: toast copy is owned by the client package's localization dictionaries, with `{count}` and `{path}` placeholders, where `{path}` comes from the database path returned in the successful tool result; English uses sentence case and the other shipped locales are provided as well.
- The reminder only tells the user to view or export the database; there is no query, export button, or interface; users view the database with SQLite tools or a database viewer.

## Preinstallation and default installation

- Add the bundle directory, package name, and its two bundled dependencies to `PLUGIN_BUNDLES` in `scripts/build-plugin-packages.ts`; the build packs the bundle and its internal packages into tarballs under `apps/cli/plugin-packages/` and writes the `bundled-plugins.json` descriptor (`name`, `version`, `file`, `bytes`, `integrity`, and display metadata read from the bundle locale); Desktop packaging copies `plugin-packages/` into the artifact.
- Add `@deepseek-ai/dsh-uitstalie-bite-report` to `DEFAULT_BUNDLED_PLUGINS.web` and `.desktop` in `packages/util/bundled-plugins/src/index.ts`; the existing `ensureDefaultBundledPlugins` handles first install, upgrade with the DSH version, records `.dsh-bundled-plugins.json`, preserves explicit user removal, and installs FWK core first per `dsh.bundle.requires`.
- The self-developed bundle's `package.json` carries `dsh.bundle.patch`, `dsh.bundle.requires`, `dsh.bundle.cleanup`, `icon.svg`, `locale/*.json` exports, and `files`; `cordis.patch.yml` inserts only the tool row and the client reminder row.

## Implementation file scope

This change updates only design documents and implements none of the following code; the scope below is for a later implementation dispatch:

- New feature package `packages/uitstalie/tool-bite-report/`: `package.json`, `tsconfig.json`, `src/index.ts`, `src/types.ts`, `src/store.ts`, tool and error definitions, `README.md` and `README.zh.md`, and `tests/` (including tool schema and failure codes, database schema, migration and concurrency, a real-composition test, and model-visible text snapshots).
- New client package `packages/uitstalie/ui-bite-report/`: `package.json` (with `dsh.client`), `tsconfig.json`, `tsdown.config.ts`, `src/index.ts`, `src/client/`, localization dictionaries, `README.md` and `README.zh.md`, and `tests/`.
- New bundle package `packages/uitstalie/bite-report-bundle/`: `package.json`, `cordis.patch.yml`, `icon.svg`, `locale/{en,zh,ja,es,fr,de,ru,pt}.json`, `src/index.ts`, `tests/`, and README pair and sidecar.
- Wiring and preinstallation: `scripts/build-plugin-packages.ts`, `packages/util/bundled-plugins/src/index.ts` and their test snapshots; register the new packages in `packages/uitstalie/README.md`, `README.zh.md`, and the sidecar; update generated catalogs and snapshots through the repository build scripts.
- Check that the default Web/Desktop preset tool faces do not hide `bite_report`; if they do, keep it explicitly in the affected presets and documents.

## Remaining open items

- Whether a later version adds a query or export tool or interface: v1 explicitly does not; if needed, it gets a separate design.
- Exact wording of reminder copy in locales other than Chinese and English and the concrete bundle icon artwork: determined during implementation per locale and self-developed bundle icon rules, without changing the trigger, frequency, or ownership fixed here.
- Concrete migration SQL for a future `SCHEMA_VERSION` above 1: decided by that future version; this document fixes only the v1 schema, version detection, and migration direction.

## Current decision

This design locks the decisions above as a v4.5 design document and awaits an implementation dispatch; this change commits only design documents and index updates, implements no plugin, changes no product code, installs nothing, and pushes nothing.
