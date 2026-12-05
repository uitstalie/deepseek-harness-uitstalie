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
 * `verify` compares the indexes with the legacy unit and exits non-zero on any
 * difference.
 *
 * @module @deepseek-ai/dsh-workspace-tools/scripts/workspace-storage-migrate
 */

import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { join } from 'node:path'
import {
  ARCHIVE_INDEX_PATH,
  LEGACY_REGISTRY_PATH,
  REGISTRY_INDEX_PATH,
  compareIndexes,
  migrateWorkspaceStorage,
  parseArchiveIndex,
  parseLegacyRegistry,
  parseRegistryIndex,
  readJson,
  rollbackWorkspaceStorage,
} from '../src/workspace-storage.ts'

/** Print the usage line and exit. */
function usage(): never {
  console.error('usage: workspace-storage-migrate.ts migrate|rollback|verify [--home <dir>]')
  process.exit(2)
}

const [action, ...rest] = process.argv.slice(2)
if (action === undefined || !['migrate', 'rollback', 'verify'].includes(action)) usage()
const homeIndex = rest.indexOf('--home')
const home = homeIndex === -1 ? resolveDshHome() : rest[homeIndex + 1]
if (home === undefined) usage()

const homePath = (relative: string): string => join(home, ...relative.split('/'))

if (action === 'migrate') {
  const result = await migrateWorkspaceStorage({ home })
  console.log(JSON.stringify(result, undefined, 2))
} else if (action === 'rollback') {
  const result = await rollbackWorkspaceStorage({ home })
  console.log(JSON.stringify(result, undefined, 2))
} else {
  const legacy = parseLegacyRegistry(await readJson(homePath(LEGACY_REGISTRY_PATH)))
  const registry = parseRegistryIndex(await readJson(homePath(REGISTRY_INDEX_PATH)))
  const archive = parseArchiveIndex(await readJson(homePath(ARCHIVE_INDEX_PATH)))
  const differences = compareIndexes(legacy, registry, archive)
  console.log(JSON.stringify({
    home,
    workspaces: legacy.workspaces.size,
    archivedSessionIds: legacy.archivedSessionIds.length,
    differences,
  }, undefined, 2))
  if (differences.length > 0) process.exit(1)
}
