---
kind: upgrade-guide
description: "A subagent write runs under its ancestor Session's workspace write lease instead of queueing behind the call that started it."
---

# Subagent writes run under their ancestor's workspace lease

English | [中文](guide.zh.md)

## Change

The workspace write lease serializes write-class tool calls per checkout, defaults every unknown tool to write, and queues a call whose Session does not hold the lease. A workflow child's `structured_output` therefore queued behind the `ralph` call that had started it: the parent waited for the child's result while the child waited for the parent's lease, and `tools/execute` never settled.

A write-class call whose Session has an ancestor holding the lease in the same process now runs under that hold. The nested write happens inside the ancestor's tool call, where claiming again would wait on itself. An unrelated Session still queues in arrival order, and `WORKSPACE_LEASE_QUEUE_TIMEOUT` still applies to it.

Affected: compositions that mount `@deepseek-ai/dsh-workspace-tools` and run subagents or workflows, and any tooling that reads `$DSH_HOME/logs/workspace-lease.jsonl` or the checkout's `lease-queue.json`.

## Migration

1. Upgrade the package; no configuration or profile change is required.
2. Run one subagent or workflow task whose child writes while the parent tool call is still running; it completes instead of waiting for the lease.
3. Confirm the nested call adds no queue entry to `$DSH_HOME/logs/workspace-lease.jsonl`, and that unrelated Sessions keep acquiring and releasing in arrival order.
4. Keep a host that runs agents in separate processes in mind: the ancestor fact is per process, so a nested call in another process still queues.
