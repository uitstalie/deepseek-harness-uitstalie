---
kind: upgrade-guide
description: "The Windows ACL sandbox runner now requires its built lib/runner.js; a checkout without build artifacts fails with SANDBOX_PREPARATION_FAILED instead of running the source through tsx."
---

# The Windows ACL sandbox runner must be built

English | [中文](guide.zh.md)

## Change

When the Windows ACL chain selected its runner, `sandbox-local` used the built `lib/runner.js` if it existed and otherwise ran `src/runner.ts` through tsx. A launch from a checkout without build artifacts therefore confined through a development loader while appearing to use the production path.

The built entry is now required: a missing file raises `SandboxPreparationError` (`SANDBOX_PREPARATION_FAILED`) naming the entry and telling the operator to run `pnpm run build:artifacts` (or `pnpm run build`), and the command does not run. The source path remains available only to tests through an internals injection. The shipped Windows chain is empty, so the source launch and the default composition are unaffected; a custom composition that supplies a Windows ACL chain is the affected surface.

Affected: deployments or developer compositions that inject a `windows-acl` chain from a working tree with no `lib/runner.js`.

## Migration

1. Run `pnpm run build:artifacts` (or `pnpm run build`) in the checkout before launching a composition that selects the Windows ACL runner.
2. Confirm the confined command runs and no `SANDBOX_PREPARATION_FAILED` naming the runner entry appears.
3. A test that must exercise the TypeScript source injects it through the provider's internals `windowsAclRunnerSource`; do not rely on a production fallback.

See the [sandbox-local contract](../../../../packages/sandbox/sandbox-local/README.md) for the Windows chain's status.
