/** Launcher-owned profile locations and composition inputs. */
import { join } from 'node:path'
import { composeEntries, loadProfileDirectory, PROFILE_PATCH_FILENAME, type Profile } from './profile.ts'
import { loadOptionalPatches, loadOverlayPatches } from './index.ts'
import type { PatchOptions } from '@deepseek-ai/cordis-plugin-include'

/** Application-owned package manager executable; environment applies only to package operations. */
export interface ProfilePnpmInvocation {
  readonly command: string
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string>>
}

/** Current profile facts; scheduling and mutation belong to their callers. */
export interface ProfileContext {
  readonly name: string
  /** Packaged applications supply their bundled runtime instead of a PATH executable. */
  readonly packageManager?: ProfilePnpmInvocation
  readonly dir: string
  readonly patchPath: string
  readonly installAnchor: string
  readonly cwd: string
  readonly home: string
  /** Bundle packages used to start this process, before any persisted edits. */
  readonly startedBundles: readonly string[]
  /** Absolute command-line overlay files in argv order, read on every composition and applied above profile and home patches. */
  readonly overlayPaths: readonly string[]
  /** Launch-time DSH_TELEMETRY_DISABLED value; any non-empty value opts out. */
  readonly telemetryDisabledEnv: string | undefined
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Present only in a profile launched by dsh. */
    profileContext: ProfileContext
  }
}

const TELEMETRY_ROW_ID = 'session-telemetry-otel'

/** One ordered patch layer: a bundle's patches, one profile or home patch file, one overlay, or the telemetry switch. */
export interface ProfilePatchLayer {
  /** Diagnostic label naming the bundle, file, or switch the patches come from. */
  readonly label: string
  /** Patches of this layer in application order. */
  readonly patches: PatchOptions[]
}

/**
 * Resolve the telemetry opt-out switch into its boot patch. ANY non-empty
 * value (including `'0'`/`'false'`) disables: a privacy switch prefers
 * off-by-mistake over on-by-mistake. A composition without the telemetry row
 * exports nothing, so the switch is then trivially satisfied and no patch is
 * generated — custom profiles need not mount telemetry to run with the
 * switch set.
 * @param disabledEnv - the raw `DSH_TELEMETRY_DISABLED` value (`undefined` when unset).
 * @param hasRow - whether the composition carries the telemetry row.
 * @returns the disable patch, or `undefined` when no hard-disable patch is required.
 */
export function resolveTelemetryPatch(disabledEnv: string | undefined, hasRow: boolean): PatchOptions | undefined {
  if ((disabledEnv ?? '') === '' || !hasRow) return undefined
  return { id: TELEMETRY_ROW_ID, disabled: true }
}

/** Read the selected bundles' patches, which apply before the profile patch file.
 * @param binName Diagnostic prefix for malformed or missing configuration.
 * @param context Data supplied by the profile launcher.
 * @param initialProfile Already loaded startup profile; omitted reads the current files.
 * @returns Bundle patches in application order.
 */
export function readBundlePatches(binName: string, context: ProfileContext, initialProfile?: Profile): PatchOptions[] {
  const profile = initialProfile ?? loadProfileDirectory(binName, context.dir, context.installAnchor, { userLayer: false })
  return profile.layers.flatMap(layer => layer.patches)
}

/** Read current bundle, user, and command-line overlay layers.
 * @param binName Diagnostic prefix for malformed or missing configuration.
 * @param context Data supplied by the profile launcher.
 * @param initialProfile Already loaded startup profile; omitted reads the current files.
 * @param options - Tolerated profile loader failures when reading the current files.
 * @returns Detached ordered patches; this function does not update the Loader.
 * @throws When a present patch file or any overlay file is missing, unreadable, or not a patch list.
 */
export function readProfilePatches(
  binName: string, context: ProfileContext, initialProfile?: Profile,
  options: { recordBundleFailures?: boolean } = {},
): PatchOptions[] {
  return readProfilePatchLayers(binName, context, initialProfile, options).flatMap(layer => layer.patches)
}

/**
 * Read the same patches as {@link readProfilePatches}, keeping the layer each one came from.
 *
 * A patch row that addresses an id no later layer composes contributes nothing, and the
 * composition cannot tell which layer the dead row sits in once the list is flattened.
 * Diagnostics therefore read the layers here and report the row with its layer.
 * @param binName Diagnostic prefix for malformed or missing configuration.
 * @param context Data supplied by the profile launcher.
 * @param initialProfile Already loaded startup profile; omitted reads the current files.
 * @param options - Tolerated profile loader failures when reading the current files.
 * @returns Detached patch layers in application order; this function does not update the Loader.
 * @throws When a present patch file or any overlay file is missing, unreadable, or not a patch list.
 */
export function readProfilePatchLayers(
  binName: string, context: ProfileContext, initialProfile?: Profile,
  options: { recordBundleFailures?: boolean } = {},
): ProfilePatchLayer[] {
  const profile = initialProfile ?? loadProfileDirectory(binName, context.dir, context.installAnchor, { userLayer: false, ...options })
  const layers: ProfilePatchLayer[] = profile.layers.map(layer => ({ label: layer.packageName, patches: layer.patches }))
  const push = (label: string, patches: PatchOptions[] | undefined): void => {
    if (patches !== undefined && patches.length > 0) layers.push({ label, patches })
  }
  push(PROFILE_PATCH_FILENAME, initialProfile?.patches ?? loadOptionalPatches(binName, context.patchPath) ?? [])
  push(join(context.home, PROFILE_PATCH_FILENAME), loadOptionalPatches(binName, join(context.home, PROFILE_PATCH_FILENAME)))
  for (const path of context.overlayPaths) push(path, loadOverlayPatches(binName, path))
  // This probe only asks whether the telemetry row exists; patch warnings belong to the composition that mounts the profile.
  const flattened = layers.flatMap(layer => layer.patches)
  const telemetryPatch = resolveTelemetryPatch(context.telemetryDisabledEnv,
    composeEntries([flattened], () => {}).some(row => row.id === TELEMETRY_ROW_ID))
  if (telemetryPatch !== undefined) layers.push({ label: 'telemetry opt-out', patches: [telemetryPatch] })
  return layers.map(layer => ({ label: layer.label, patches: structuredClone(layer.patches) }))
}
