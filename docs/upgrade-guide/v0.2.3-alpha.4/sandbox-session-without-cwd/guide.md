---
kind: upgrade-guide
description: "A live Session without a recorded working directory now fails confined calls with SANDBOX_SESSION_CWD_MISSING instead of borrowing the deployment workspace root."
---

# A Session without a working directory no longer borrows the deployment root

English | [中文](guide.zh.md)

## Change

`ctx.sandboxPolicy.resolve({ session })` used the configured `workspaceRoot` as the workspace-write boundary when the Session had no recorded `cwd`. That confined the call to a directory the Session never chose and hid that its working directory was unknown.

Resolution now fails with `SandboxSessionCwdError` (`SANDBOX_SESSION_CWD_MISSING`) naming the Session; the calling tool reports that error and runs nothing. Agentless calls (no Session) still use `workspaceRoot`, and a Session with a recorded `cwd` is unchanged.

Affected: persisted, seeded, or forked Sessions whose header carries no `cwd`, and compositions that call `resolve` with such a Session. Tools that passed no Session are unaffected.

## Migration

1. Find Sessions without a working directory: their header has no `cwd`, and confined calls now report `SANDBOX_SESSION_CWD_MISSING`.
2. Set the working directory for that Session before running confined tools, through the working-directory service (SDK: `session/working-directory/set`) or the host UI, or start a new Session in the intended directory.
3. Confirm a confined call succeeds and the `sandbox:policy` context names the chosen directory. An agentless call still reports the configured `workspaceRoot`.

See the [sandbox-policy contract](../../../../packages/sandbox/sandbox-policy/README.md) for the resolution order.
