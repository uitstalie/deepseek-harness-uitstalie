/**
 * The assembled Web snapshot files, and the decision to leave them to the Web
 * snapshot lane.
 *
 * The lib-mode recorded-session lane boots process scenarios; the browser-backed
 * Web snapshot adapters under `apps/web/tests` belong to the Web snapshot lane.
 * Deferring them is a visible, named skip: the config prints every deferred file,
 * and a switch that defers nothing, or defers outside the lane it describes, is
 * a failure rather than a silent no-op.
 */

import { globSync } from 'node:fs'

/** Environment variable that defers the assembled Web snapshot adapters. */
export const WEB_SNAPSHOT_SKIP_ENV = 'DSH_SNAPSHOT_SKIP_WEB_ADAPTERS'

/** Include glob of the assembled Web snapshot adapters. */
export const WEB_SNAPSHOT_INCLUDE = 'apps/web/tests/**/*.snapshot.ts'

/**
 * List the assembled Web snapshot adapters.
 * @param root - Repository root.
 * @returns Sorted repository-relative paths with forward slashes.
 */
export function webSnapshotAdapterFiles(root: string): string[] {
  return globSync(WEB_SNAPSHOT_INCLUDE, { cwd: root })
    .map(path => path.replaceAll('\\', '/'))
    .sort()
}

/** What the snapshot config includes, and the skip it announces. */
export interface WebSnapshotAdapterPlan {
  /** Include entries for the recorded-session snapshot config. */
  readonly include: readonly string[]
  /** Line naming every deferred file, when the switch defers them. */
  readonly notice?: string
}

/**
 * Decide whether the recorded-session snapshot lane includes the Web adapters.
 * @param options - Example mode, the skip switch, and the adapters the Web lane owns.
 * @returns The include entries and the skip notice.
 * @throws If the switch defers nothing, or is set outside the lib-mode lane it
 *   describes; either way the operator would believe coverage moved elsewhere.
 */
export function planWebSnapshotAdapters(options: {
  readonly mode: 'lib' | 'source'
  readonly skip: boolean
  readonly files: readonly string[]
}): WebSnapshotAdapterPlan {
  if (!options.skip) return options.mode === 'lib' ? { include: [WEB_SNAPSHOT_INCLUDE] } : { include: [] }
  if (options.mode !== 'lib') {
    throw new Error(`${WEB_SNAPSHOT_SKIP_ENV} only applies to the assembled Web snapshot lane`
      + ' (DSH_EXAMPLE_MODE=lib); unset it instead of silently skipping nothing')
  }
  if (options.files.length === 0) {
    throw new Error(`${WEB_SNAPSHOT_SKIP_ENV} is set, but no file matches ${WEB_SNAPSHOT_INCLUDE};`
      + ' the Web snapshot lane it defers to would run nothing')
  }
  return {
    include: [],
    notice: `snapshot config: ${WEB_SNAPSHOT_SKIP_ENV}=1 defers ${String(options.files.length)} assembled Web`
      + ` snapshot file(s) to the Web snapshot lane (${WEB_SNAPSHOT_INCLUDE}): ${options.files.join(', ')}`,
  }
}
