---
kind: upgrade-guide
description: "A timed schedule delivery that fails now stores lastDeliveryFailure with an explicit retry point (schedule domain v3) instead of only logging a warning and staying due."
---

# A failed schedule delivery stores its retry point

English | [中文](guide.zh.md)

## Change

A timed delivery that committed no receipt only logged a warning and left the task due, so the next drive retried it immediately with no user- or model-visible failure. The stored task now carries an optional `lastDeliveryFailure: { failedAt, reason, nextAttemptAt }`. The failure is visible through `catalog`, `list`, and `view` (and the `schedule_*` tools), and the retry point is the whole retry obligation: the timer arms it, an earlier drive attempts nothing, a recurring task repeats the failed occurrence before advancing, and a successful delivery clears the field. A failed retry stores a later point; there is no other retry loop. `status` keeps its meaning.

The schedule domain is now version 3 with `compatibleVersions: [1, 2]`. Version-1 and version-2 rows read in place without a write; the next edit or delivery stamps version 3. An older harness (version-2 schema, strict decode) refuses a version-3 unit with `version-mismatch` rather than rejecting it as an invalid record.

A new validated Config key, `deliveryRetrySeconds` (integer, default 60), sets the delay between the failure and its retry point.

Affected: stored schedule tasks and their read model; a deployment that rolls back to a harness built before this change will refuse the upgraded schedule unit.

## Migration

1. Upgrade the runtime. Existing version-1 and version-2 schedule rows open unchanged; the next edit or delivery rewrites that row as version 3.
2. Set `deliveryRetrySeconds` in the schedule plugin configuration when 60 seconds is not the right backoff for the deployment.
3. After a failed delivery, read the task through `schedule_view` or `schedule_list` (or `catalog`): `lastDeliveryFailure.failedAt` names the failure, `reason` is the bounded cause, and `nextAttemptAt` is when the next attempt fires. A restart resumes that stored point without recomputing it.
4. Confirm a successful retry clears `lastDeliveryFailure`; a task whose failure persists shows a later `nextAttemptAt` after each failed attempt.

See the [schedule contract](../../../../packages/schedule/schedule/README.md) for the retry and recovery semantics.
