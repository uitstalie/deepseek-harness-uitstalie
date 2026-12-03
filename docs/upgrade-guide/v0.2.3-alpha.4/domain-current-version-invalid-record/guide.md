---
kind: upgrade-guide
description: "A storage-domain record that fails its schema while carrying the current domain version now fails the domain open instead of being backed up and skipped."
---

# A corrupt current-version domain record fails the open

English | [中文](guide.zh.md)

## Change

A domain declaring `invalidRecords: 'backup-and-skip'` used to move every schema-invalid record aside and continue. That also hid records written by the current domain version, where an invalid value means the writer produced data its own schema rejects — corruption, not a legacy shape.

The open now backs up and skips a record only when the medium stamped it with an older accepted version (`compatibleVersions`). A record stamped with the current version still fails with `invalid-record`, naming its table and key. A successful open reports what it skipped through the domain handle's `health`: `{ status: 'healthy', skippedRecords: 0 }` or `{ status: 'degraded', skippedRecords: n }`.

Affected: the `session_projcache` domain (the Session projection cache) and any other domain declaring `invalidRecords: 'backup-and-skip'`, such as `client-ui-forge` states. Domain handles are unchanged otherwise.

## Migration

1. Start the application. If a domain open fails with `invalid-record`, read the reported table and key.
2. Treat the named record as corrupt derived data: remove or move its document — for the projection cache, `<storage root>/session_projcache/sessions/<key>.json` — and restart. The Session is rebuilt by a cold read and a fresh checkpoint.
3. Confirm the application starts. For a domain that still salvaged predecessor records, inspect `domain.health` (for example `{ status: 'degraded', skippedRecords: 1 }`) to see how many records were backed up.
4. If the failure repeats, the writer that produced the record is defective; report it rather than deleting the record on every start.

See the [domain contract](../../../../packages/storage/storage-domain/README.md) for the open sequence.
