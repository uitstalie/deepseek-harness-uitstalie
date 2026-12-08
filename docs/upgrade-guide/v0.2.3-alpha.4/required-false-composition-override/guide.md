---
kind: upgrade-guide
description: "A Loader row may declare `required: false` so a composition that keeps a required startup capability out on purpose still boots."
---

# A composition can keep a required startup entry out with `required: false`

English | [中文](guide.zh.md)

## Change

Startup judges these ids as required wherever a composition declares their rows: `agent-loop`, `webserver`, `web-runtime`, `modules`, `connection`, `headless-runner`, `acp`, and `sdk-jsonrpc-server`. A required row that is disabled or missing rejected the whole boot with `startup failed: 1 required plugin did not activate`, even when a profile kept that capability out deliberately — a test profile disables `headless-runner` because its own driver boots the application and drives the Agent.

A Loader row may now declare `required: false`. The audit drops that id for that composition only; the id stays required in every composition whose row does not carry the override, and a required row that exists but never activates still rejects startup. The shipped profile templates declare no override.

Affected: authors of profile and `--patch` overlay `cordis.patch.yml` files, and test compositions that mount the application without the CLI runner.

## Migration

1. If your composition disables one of the ids above on purpose, add the override to the row that declares it:

   ```yaml
   - id: headless-runner
     disabled: true
     required: false
   ```

2. Add it only where the capability is deliberately absent. Without the override the id stays required, so a row that regresses to disabled fails boot.
3. Start `dsh`; confirm boot proceeds and the startup diagnostic does not name that id.
4. Remove the override once the row activates again, so a later accidental disable fails loud.
