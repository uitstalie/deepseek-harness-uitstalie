/**
 * Move a harness home between the legacy and current workspace storage layouts.
 *
 * Usage (from the repository root):
 *
 *     pnpm exec tsx packages/uitstalie/workspace-tools/scripts/workspace-storage-migrate.ts \
 *       migrate|dry-run|rollback|verify|status|drill [--home <dir>]
 *
 * `--home` defaults to `$DSH_HOME` (or `~/.dsh`). `migrate` writes the registry
 * and archive indexes and copies the workspace records into `workspace/`;
 * `rollback` removes those files and restores the legacy unit's Session sets;
 * `dry-run` reports what `migrate` would copy without writing anything; `verify`
 * compares the indexes with the legacy unit, records the outcome in
 * `workspace/.dual-write.json`, and exits non-zero on any difference; `status`
 * prints the counters and the four window conditions; `drill` rolls a copy of
 * the home back and records the outcome as window condition four.
 *
 * @module @deepseek-ai/dsh-workspace-tools/scripts/workspace-storage-migrate
 */

import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { join } from 'node:path'
import {
  drillWorkspaceRollback,
  migrateWorkspaceStorage,
  planWorkspaceMigration,
  recordsMigrationState,
  rollbackWorkspaceStorage,
} from '../src/workspace-storage.ts'
import {
  readDualWriteCounters,
  recordRollbackDrill,
  verifyWorkspaceStorage,
  windowMaturity,
} from '../src/workspace-storage-dual.ts'

/** Print the usage line and exit. */
function usage(): never {
  console.error('usage: workspace-storage-migrate.ts migrate|dry-run|rollback|verify|status|drill [--home <dir>]')
  process.exit(2)
}

const [action, ...rest] = process.argv.slice(2)
if (action === undefined || !['migrate', 'dry-run', 'rollback', 'verify', 'status', 'drill'].includes(action)) usage()
const homeIndex = rest.indexOf('--home')
const home = homeIndex === -1 ? resolveDshHome() : rest[homeIndex + 1]
if (home === undefined) usage()

if (action === 'migrate') {
  const result = await migrateWorkspaceStorage({ home })
  console.log(JSON.stringify(result, undefined, 2))
} else if (action === 'rollback') {
  const result = await rollbackWorkspaceStorage({ home })
  console.log(JSON.stringify(result, undefined, 2))
} else if (action === 'status') {
  const counters = await readDualWriteCounters(home) ?? null
  console.log(JSON.stringify({
    home,
    counters,
    // The writer's mode, not this shell's: a diagnostic shell says nothing
    // about the running app.
    mirrorMode: counters?.mode ?? null,
    records: await recordsMigrationState(home),
    window: windowMaturity(counters ?? undefined),
    note: counters?.mode === undefined
      ? 'no mirror write is recorded yet, so the writing process has not declared a mode'
      : 'mode recorded by the last mirror write, i.e. the process that projected the index; '
        + 'the window verdict is evidence for a person, not a switch — set DSH_WORKSPACE_STORAGE=unified yourself',
  }, undefined, 2))
} else if (action === 'dry-run') {
  // Read-only by construction: the plan stats and samples the legacy tree and
  // writes nothing, which is what makes it safe to run against a live home.
  const plan = await planWorkspaceMigration(home)
  console.log(JSON.stringify({ action: 'dry-run', ...plan }, undefined, 2))
} else if (action === 'drill') {
  const result = await drillWorkspaceRollback({ home })
  const counters = await recordRollbackDrill(home, result)
  console.log(JSON.stringify({ home, result, lastRollbackDrill: counters.lastRollbackDrill }, undefined, 2))
  if (!result.ok) process.exit(1)
} else {
  const result = await verifyWorkspaceStorage({ home })
  console.log(JSON.stringify(result, undefined, 2))
  if (result.differences.length > 0) process.exit(1)
}
