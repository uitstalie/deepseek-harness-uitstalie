/**
 * Move a harness home between the legacy and current workspace storage layouts.
 *
 * Usage (from the repository root):
 *
 *     pnpm exec tsx packages/uitstalie/workspace-tools/scripts/workspace-storage-migrate.ts \
 *       migrate|rollback|verify [--home <dir>]
 *
 * `--home` defaults to `$DSH_HOME` (or `~/.dsh`). `migrate` writes the registry
 * and archive indexes and copies the workspace records into `workspace/`;
 * `rollback` removes those files and restores the legacy unit's archive set;
 * `verify` compares the indexes with the legacy unit, records the outcome in
 * `workspace/.dual-write.json`, and exits non-zero on any difference.
 *
 * @module @deepseek-ai/dsh-workspace-tools/scripts/workspace-storage-migrate
 */

import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { join } from 'node:path'
import { migrateWorkspaceStorage, rollbackWorkspaceStorage } from '../src/workspace-storage.ts'
import { readDualWriteCounters, verifyWorkspaceStorage } from '../src/workspace-storage-dual.ts'

/** Print the usage line and exit. */
function usage(): never {
  console.error('usage: workspace-storage-migrate.ts migrate|rollback|verify|status [--home <dir>]')
  process.exit(2)
}

const [action, ...rest] = process.argv.slice(2)
if (action === undefined || !['migrate', 'rollback', 'verify', 'status'].includes(action)) usage()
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
    note: counters?.mode === undefined
      ? 'no mirror write is recorded yet, so the writing process has not declared a mode'
      : 'mode recorded by the last mirror write, i.e. the process that projected the index',
  }, undefined, 2))
} else {
  const result = await verifyWorkspaceStorage({ home })
  console.log(JSON.stringify(result, undefined, 2))
  if (result.differences.length > 0) process.exit(1)
}
