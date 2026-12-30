/** Localizable rejections shared by profile management operations. */
import type { PluginCompatibility } from '@deepseek-ai/dsh-app-boot'
import type { IncompatiblePlugin, ManagementError } from './types.ts'

/** Expected management rejection; presentation belongs to the caller's locale. */
export class ManagementFailure extends /* plain-error: legacy */ Error {
  /** Code rendered by the caller's locale dictionary. */
  readonly code: ManagementError['code']
  /** The packages an `incompatible-version` rejection names. */
  readonly incompatible: IncompatiblePlugin[] | undefined
  /** Enabled dependents of a `required-by-bundle` rejection. */
  readonly dependents: string[] | undefined
  /** Required package names an unsatisfied `bundle-requires` rejection names. */
  readonly requires: string[] | undefined
  /** Explicit diagnostic for `bundle-requires`. */
  readonly diagnostic: string | undefined
  /**
   * @param code Localizable management rejection.
   * @param incompatible Packages the running DSH version rejects, for `incompatible-version`.
   * @param details Additional structured refusal details.
   */
  constructor(code: ManagementError['code'], incompatible?: IncompatiblePlugin[], details?: {
    dependents?: readonly string[]
    requires?: readonly string[]
    diagnostic?: string
  }) {
    super(code)
    this.code = code
    this.incompatible = incompatible
    this.dependents = details?.dependents === undefined ? undefined : [...details.dependents]
    this.requires = details?.requires === undefined ? undefined : [...details.requires]
    this.diagnostic = details?.diagnostic
  }
}

/**
 * Drop the exemption status from an unexempted compatibility result.
 * @param issue Result whose exemption is not active.
 * @returns The package, runtime, and unmet DSH requirements.
 */
export function incompatiblePlugin(issue: PluginCompatibility): IncompatiblePlugin {
  return { name: issue.name, version: issue.version, runtimeVersion: issue.runtimeVersion, requirements: issue.requirements }
}
