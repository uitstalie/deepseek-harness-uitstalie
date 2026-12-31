# refresh state.json

English | [中文](refresh-state-json.zh.md)

Status: first slice implemented in `packages/uitstalie/refresh` (`.dsh/state.json` read, validate, compare, and update for project_overview); awaiting review | Corrected 2026-12-31 per user clarification; first slice implemented 2026-12-31 | Source: the user directed that each subcommand's `sha256` checksum live in a separate `state.json`, replacing the single whole-`.dsh` ID in `.dsh/fwk-state.json`; the design records location and JSON structure, per-subcommand entries, reading, comparison, and update timing, external-modification detection, and no write on unchanged content. The user further clarified that `refresh project_overview` is validation-only and never writes documents, so a subcommand that only validates updates its entry only when validation passes and the covered content differs from the recorded digest. This document replaces the uniform state ID section of [Tool-first FWK redesign](fwk-tool-first.md) for the state file. The first slice is implemented in `packages/uitstalie/refresh` for project_overview validation entries; no document write path exists.

> Status update (2026-12-31): wholly withdrawn; kept as a historical record only. Under [FWK refresh tool design](fwk-refresh-design.md), the `.dsh/state.json` state entries, digest comparison, and update mechanism are all removed and are no longer a design basis; this design does not require automatically deleting an existing `.dsh/state.json` file. The withdrawal is implemented in source: `refresh` no longer reads or writes `.dsh/state.json`.

## Scope

FWK keeps one state file per workspace under `.dsh/state.json`. It holds one entry per subcommand that updates it; each entry records that subcommand's `sha256` over its own coverage. This file replaces `.dsh/fwk-state.json` and its single whole-`.dsh` ID. The file is not a document the agent writes through `refresh`; each subcommand reads, compares, and updates its own entry as part of its operation. A validation-only subcommand such as `project_overview` writes no workspace document; it writes only its own state entry when validation passes and its covered content differs from the recorded digest.

## Location and JSON structure

The state file sits at `.dsh/state.json` under the workspace root. The JSON object has a version field and a map keyed by the registered item name:

```json
{
  "version": 1,
  "subcommands": {
    "project_overview": {
      "sha256": "<64 lowercase hex characters>",
      "updatedAt": "2026-12-31T00:00:00Z"
    }
  }
}
```

`version` is the state format version. `subcommands` maps each item name to its entry. Each entry has exactly `sha256` and `updatedAt`: `sha256` is the lowercase hex digest over that item's coverage, and `updatedAt` is the UTC timestamp of the last write to that entry. An entry exists only after that subcommand's first successful operation that records its coverage; a validation-only subcommand records its entry only after its first passing validation. A subcommand does not create entries for other items. A malformed JSON file, an unsupported `version`, or an entry without a valid `sha256` is an explicit failure naming the file and the reason; it is never treated as a missing file and never silently reset. An absent file is an unrecorded state.

## Per-subcommand entries

Every `refresh` sub-maintenance item that keeps state uses its registered item name as its key. `project_overview` uses the `project_overview` entry described below. Another item defines its own coverage and writes only its own entry; for example an item `other_item` that maintains its own workspace documents writes `subcommands.other_item.sha256`. The `refresh` shell does not read, validate, or write state entries; `list` and `help` leave the state file untouched. Overlapping coverage between items is allowed; their entries are independent, and each item compares the hash of its own coverage.

When an owner subplugin is unloaded, its item disappears from future calls but its existing entry is left in the file untouched, just like its existing files; it is never treated as stale and deleted.

## project_overview coverage and computation

The `project_overview` coverage is `AGENTS.md` at the workspace root together with the whole `.dsh/workspace/` subtree, including `.dsh/workspace/index.md`, all files under `.dsh/workspace/docs/`, and directories under `.dsh/workspace/`. Files outside that coverage, such as `.dsh/state.json`, `.dsh/refresh/`, or other workspace files, are not hashed.

Computation: enumerate covered entries in sorted order by workspace-relative path using `/` separators; record each directory as `dir:<path>`, and each regular file as `file:<path>:<sha256 of raw file bytes>`; join records with a newline and take the `sha256` of the UTF-8 bytes of the joined text. Missing covered files or directories contribute no record, so creating or removing one changes the digest. The digest is the 64 lowercase hex characters stored in `subcommands.project_overview.sha256`.

## Read, compare, and update timing

A subcommand reads its entry when its operation starts. If `.dsh/state.json` is absent, or the entry is absent from `subcommands`, the state is `unrecorded`. The subcommand computes the current coverage digest and compares it with the recorded `sha256`:

- matching digest, no content difference, and a successful operation: report `unchanged` and write nothing, including `.dsh/state.json`;
- differing digest: report `changed` because the covered content changed or was modified externally, revalidate the covered documents, and report the external change;
- missing file or entry: report `unrecorded` and validate the covered documents from the current workspace.

After its operation succeeds and covered content differs from the recorded digest, the subcommand atomically writes the updated entry with the new digest and `updatedAt` on the same commit path. A validation-only subcommand applies this rule as follows: when validation passes and the digest differs from the recorded value or the entry is absent, it writes only its own `.dsh/state.json` entry and no workspace document; when validation fails because a covered document is missing or violates a rule, it writes no document and does not update its entry, and reports the failure. The write preserves every other entry in `subcommands` and keeps the version. If the state write fails, the result reports the failure and the entry stays unchanged; the subcommand never reports state as updated when it was not. A call that records no coverage change and does not pass a changed validation does not rewrite the state file.

## External modification detection

Any change to covered content outside the subcommand's own operation, including an edit by a person, another tool, or another subcommand sharing the coverage, changes the computed digest. On the next call that subcommand sees the differing `sha256` and reports `changed` with the current state; it revalidates and reports what changed rather than assuming the recorded hash is current. It does not roll back or overwrite external changes except through its normal operation rules; a validation-only subcommand does not modify documents at all and only updates its own entry when validation passes.

## Assumptions awaiting decision

- The state file location `.dsh/state.json` and filename.
- The top-level fields `version` and `subcommands`, and per-entry fields `sha256` and `updatedAt`.
- The per-item key is the registered item name; no separate alias or `coverage` field is stored in JSON.
- The `project_overview` coverage `AGENTS.md` plus `.dsh/workspace/`, and the record format `dir:<path>` and `file:<path>:<sha256 of bytes>` joined with newlines.
- A validation-only subcommand creates or updates its entry only when validation passes and its coverage digest differs from the recorded value; validation failure leaves both documents and the entry untouched.
- A malformed state file is an explicit failure, not a silent reset.
