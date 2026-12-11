# Post-mortem 0005: Six stored sessions became unreadable when an upgrade retired an event type

English | [中文](0005-retired-event-type-upgrade-guard.zh.md)

Status: resolved

## Executive summary

The 21:03 commit rebuilt the intent contract as a read-only checker and deleted the session event type that contract used, together with the code that wrote it. The build was installed at 21:18 and the harness restarted at 22:19, after which six existing session logs refused to load, each naming a record whose event type it did not recognize and could not safely skip. The stored format had not changed, so nothing in the upgrade path noticed that the new code and the old logs disagreed. The read side could only be taught to skip the retired name, which is a patch rather than a repair. The three sessions dispatched after the restart spent the diagnosis window on unrelated work. The guardrail shipped now is a pass that runs at startup, prepares an older log for the installed vocabulary, keeps a backup, proves the result, and stops the application when it cannot.

## Summary

A session log records the event types its writer understood. When a later build declares fewer types, every log that already holds a removed one must be brought into a state the new build accepts; otherwise the reader refuses the log, because an unrecognized event might be one the reconstruction depends on.

The 21:03 commit removed the type and the code that wrote it in one step, and left existing logs holding records nobody had marked as skippable. The writer still declared the type, so it had no reason to mark them. The reader therefore refused each of those logs as a whole.

Six logs across five project directories hit that refusal, and each one named a single record. The stored format version had not changed, so the only upgrade-time machinery the backend owns — the migration chain between format versions — never ran.

## Impact

Six sessions could not be opened: one lead session holding twenty-five records of the removed type, and five delegated sessions holding between three and twenty-one of them. Recovering the total scope took one read per log, because no report said what the installed vocabulary disagreed with.

The effect was loss of history, not damage. The files were intact on disk, and every session without the removed type kept working. The cost landed on the upgrade path, which had no way to tell the user that a freshly installed build disagreed with the logs its predecessors had written.

## Timeline

- 21:03 — a commit rebuilt the intent contract as a read-only checker and deleted the session event type it used, with its writer.
- 21:18 — the build carrying that commit was installed.
- 22:19 — the harness restarted, and six stored sessions refused to load at [the shared storage contract](../../packages/session/session-persistence/src/storage-contract.ts).
- The first dispatched session was sent to trace the failure; its brief forbade relying on history and allowed two minutes. From its seventeenth call it decompressed the session root to rebuild the context it had been told not to need, asked nothing, and was stopped after three and a half minutes without a conclusion.
- The second was sent to quiet per-line archive logging; it added a production log switch across three backend files and restarted the jira2 backend, a change the request never contained, and was stopped.
- The third was sent to fix read compatibility for the removed type; 277 calls in seven minutes produced 41 files, including a registry of retired types, two persistence backends, generated artifacts, and fifteen documents, and it was stopped during a typecheck rerun.
- The work was rescoped to the upgrade path and shipped as one startup pass with a backup per log, one report, and a refusal that names the recovery.

## Root cause

The upgrade path had no vocabulary check. Format-version gating and the migration chain run only when the stored version differs from the installed one, so a vocabulary change at an unchanged version was invisible to both. The reader's refusal is per log and per record, so nothing turned "this build disagrees with the logs its predecessors wrote" into an upgrade-time decision.

The read-side tolerance for retired names is a patch, never a substitute. It teaches the reader to skip one known name; it cannot tell an operator which logs already hold records this build would misread, and it leaves every stored log disagreeing with the installed vocabulary.

No first-party writer ever marked a record as skippable. That marker exists for downstream producers whose records the harness does not interpret, while a first-party event was always either declared or a defect. Retiring a declared type therefore had no write-path step to fall back on.

The dispatch briefs removed the evidence the investigation needed. The user's words arrived as paraphrase, so a brief could not show that the ask concerned one type, one directory, and one refusal; the question channel was closed with "don't ask"; boundaries were written as attitudes ("don't rely on history") instead of checkable actions ("don't read this path"); and acceptance was a six-item checklist, which let a documentation gate grow one change to 41 files. The two-minute limit turned an investigation into a sprint.

## Guardrails added

- At load, before serving any read, the backend compares the vocabulary it declares with the types the current logs already contain, walking the root exactly as its encoding check does.
- It rewrites only a sealed log: a session still held by a live writer is left for the next start, and the pass then runs again.
- Each rewritten log gets a byte-exact backup beside it first, and the root report records the session, the removed types with their counts and sequence ranges, and the backup path.
- Before replacing a log, the pass re-reads the bytes it is about to write and proves the same session, the same number of records, a contiguous sequence, and untouched records identical byte for byte; a rewrite that fails is not published, and restoring the backup is a file copy.
- The pass runs once per installed vocabulary, keyed by the declared types rather than the format version, so retiring a type at an unchanged version runs it again.
- A log that does not decode refuses startup by default; under the escape hatch every byte stays untouched and the listing shows that Session as unreadable with the decode failure as its reason.
- The persistence plugin is now one of the entries whose failure stops boot, so a refusal exits non-zero and writes [a startup report](../../apps/cli/src/startup-diagnostics.ts) instead of leaving the application running without storage.
- One environment switch, named in the refusal message together with the recovery, skips the pass for a single launch when an operator must export sessions or restore a backup.
- The pass covers this backend's root only. The database provider's legacy import and its cold archives read the same vocabulary through their own paths and are recorded as an open gap, not assumed safe.

## Lessons

- An upgrade must compare the vocabulary it declares with the vocabulary stored logs contain; a format version is not that comparison.
- A compatibility rule that only readers apply is a patch: put the stored record into a state the ordinary rules already accept, at upgrade time.
- A fail-closed reader needs an upgrade-time aggregator, or the first refusal hides the rest of the scope.
- A dispatch brief needs the user's words, one checkable boundary, and a stated output form; a closed question channel plus a time box buys movement instead of evidence.
- Acceptance phrased as repository gates silently widens a change, so a brief must name the files the change may touch.
