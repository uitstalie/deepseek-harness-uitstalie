/**
 * Launch arguments the Electron main process passes to a Desktop Host.
 *
 * The Host starts as a plain Node child of the Electron executable, so its
 * arguments are the only startup contract: the three directory positions are
 * required and must exist, the package-manager pair is all-or-nothing, and the
 * receiver path is a named option. A missing or unusable value fails here with
 * its argument name instead of being replaced by a guessed layout.
 */

import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { parseArgs } from 'node:util'

/** One parsed Host launch. */
export interface DesktopHostLaunch {
  /** Immutable packages carried by the current application. */
  readonly runtimeDir: string
  /** Desktop plugin profile and child working directory. */
  readonly projectDir: string
  /** Dependency payload exposed to the profile as `DSH_PRIMARY_RUNTIME`. */
  readonly primaryRuntime: string
  /** Bundled pnpm entry and Node launcher directory, when package operations are configured. */
  readonly packageManager?: { readonly pnpm: string; readonly nodeBin: string }
  /** Absolute path of the receiver preinstalled by Desktop. */
  readonly frameReceiverPath?: string
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Require one absolute path whose target satisfies `accept`. */
function pathArgument(value: string | undefined, name: string, accept: (path: string) => boolean, kind: string): string {
  if (value === undefined || value === '') throw /* plain-error: legacy */ new Error(`desktop host: ${name} is required`)
  if (!isAbsolute(value)) throw /* plain-error: legacy */ new Error(`desktop host: ${name} must be an absolute path`)
  let accepted = false
  try {
    accepted = accept(value)
  } catch (error: unknown) {
    throw /* plain-error: legacy */ new Error(`desktop host: ${name} does not exist (${value}): ${describe(error)}`)
  }
  if (!accepted) throw /* plain-error: legacy */ new Error(`desktop host: ${name} is not a ${kind}: ${value}`)
  return value
}

/**
 * Parse the Host's process arguments into the launch contract.
 * @param argv - arguments after the script path; `[runtimeDir, projectDir, primaryRuntime, ...]`.
 * @returns the validated launch.
 * @throws {Error} naming the argument when a required path is absent, relative, or missing, when the
 *   package-manager pair is incomplete, or when the receiver path is relative or unparsable.
 */
export function parseDesktopHostLaunch(argv: readonly string[]): DesktopHostLaunch {
  const [runtimeDir, projectDir, primaryRuntime, ...rest] = argv
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: { 'frame-receiver-path': { type: 'string' } },
  })
  if (positionals.length !== 0 && positionals.length !== 2) {
    throw /* plain-error: legacy */ new Error('desktop host: pass pnpm and nodeBin together, or neither')
  }
  const frameReceiverPath = values['frame-receiver-path']
  if (frameReceiverPath !== undefined && !isAbsolute(frameReceiverPath)) {
    throw /* plain-error: legacy */ new Error('desktop host: --frame-receiver-path must be an absolute path')
  }
  const [pnpm, nodeBin] = positionals
  return {
    runtimeDir: pathArgument(runtimeDir, 'runtimeDir', path => statSync(path).isDirectory(), 'directory'),
    projectDir: pathArgument(projectDir, 'projectDir', path => statSync(path).isDirectory(), 'directory'),
    primaryRuntime: pathArgument(primaryRuntime, 'primaryRuntime', path => statSync(path).isDirectory(), 'directory'),
    ...pnpm === undefined || nodeBin === undefined ? {} : {
      packageManager: {
        pnpm: pathArgument(pnpm, 'pnpm entry', path => statSync(path).isFile(), 'file'),
        nodeBin: pathArgument(nodeBin, 'nodeBin', path => statSync(path).isDirectory(), 'directory'),
      },
    },
    ...frameReceiverPath === undefined ? {} : { frameReceiverPath },
  }
}
