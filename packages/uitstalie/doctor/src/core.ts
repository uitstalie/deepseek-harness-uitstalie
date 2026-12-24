/**
 * Read-only doctor diagnostic core for the self-developed plugin bundles.
 *
 * The core reads the generic contribution snapshot from `ctx.dafeiyu`, bundle
 * and row state from `ctx.pluginManager` when composed, and the organizer's
 * stale legacy configuration names. It performs no writes, repairs, or
 * contribution rebuilds and reports only names, states, and failure summaries.
 *
 * @module @deepseek-ai/dsh-doctor/core
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-dafeiyu'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import type { BundleInfo, PluginInfo } from '@deepseek-ai/dsh-plugin-manager'

/** Bundle package names owned by this branch whose health the doctor summarizes. */
export const SELF_DEVELOPED_BUNDLES: readonly string[] = [
  '@deepseek-ai/dsh-uitstalie-fwk-core',
  '@deepseek-ai/dsh-uitstalie-home-backup',
  '@deepseek-ai/dsh-uitstalie-memory',
  '@deepseek-ai/dsh-uitstalie-models',
  '@deepseek-ai/dsh-uitstalie-personality',
  '@deepseek-ai/dsh-uitstalie-token-calculator',
  '@deepseek-ai/dsh-uitstalie-workspace',
  '@deepseek-ai/dsh-uitstalie-writing-lint',
]

/** A tri-state fact reported as a string so every output surface carries the same value. */
export type TriState = 'yes' | 'no' | 'unknown'

/** One bundle's read-only installation, selection, and live enablement facts. */
export interface DoctorBundleReport {
  /** Bundle package name. */
  readonly name: string
  /** Whether the bundle files are available (`installation`, `profile`, or missing). */
  readonly installed: TriState
  /** Whether the profile selects the bundle. */
  readonly selected: TriState
  /** Whether the bundle is selected and its declared rows are live and enabled. */
  readonly enabled: TriState
  /** Read availability reported by the plugin manager, or `unknown` without one. */
  readonly availability: 'installation' | 'profile' | 'missing' | 'unknown'
  /** Whether the bundle has no issue. */
  readonly healthy: boolean
  /** Bundle-level management error, when the plugin manager reported one. */
  readonly error?: {
    /** Management error code. */
    readonly code: string
    /** Optional diagnostic text from the plugin manager. */
    readonly diagnostic?: string
  }
}

/** One generic contribution registration as observed in the organizer's snapshot. */
export interface DoctorContributionReport {
  /** Contribution id from the organizer registration. */
  readonly id: string
  /** Observed registration state. */
  readonly state: 'starting' | 'active' | 'failed' | 'stopped'
  /** One-line failure summary, when the state is `failed`. */
  readonly failure?: string
}

/** One diagnostic issue with a stable code, subject, and message. */
export interface DoctorIssue {
  /** Severity: `error` blocks health; `warning` needs attention. */
  readonly severity: 'error' | 'warning' | 'info'
  /** Stable machine-readable issue code. */
  readonly code: string
  /** Bundle name, contribution id, or configuration key the issue is about. */
  readonly subject: string
  /** Human-readable one-line explanation. */
  readonly message: string
}

/** The complete read-only doctor report shared by the tool and `/doctor`. */
export interface DoctorReport {
  /** True when the report carries no issue. */
  readonly healthy: boolean
  /** Self-developed bundles in stable name order. */
  readonly bundles: DoctorBundleReport[]
  /** Registered generic contributions in stable id order. */
  readonly contributions: DoctorContributionReport[]
  /** Issues sorted by severity, code, subject, and message. */
  readonly issues: DoctorIssue[]
}

const SEVERITY_RANK: Readonly<Record<DoctorIssue['severity'], number>> = {
  error: 0,
  warning: 1,
  info: 2,
}

function compareText(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function compareIssues(left: DoctorIssue, right: DoctorIssue): number {
  const severity = SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity]
  if (severity !== 0) return severity
  return compareText(left.code, right.code)
    || compareText(left.subject, right.subject)
    || compareText(left.message, right.message)
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function availabilityOf(info: BundleInfo): DoctorBundleReport['availability'] {
  return info.availability
}

function triStateOf(value: boolean): TriState {
  return value ? 'yes' : 'no'
}

function issueOf(
  severity: DoctorIssue['severity'],
  code: string,
  subject: string,
  message: string,
): DoctorIssue {
  return { severity, code, subject, message }
}

/**
 * Collect the read-only doctor report.
 *
 * Never writes configuration, never repairs a plugin, never calls contribution
 * `create()` again, and never includes configured values or credentials: only
 * bundle and contribution ids, states, and failure summaries are returned.
 * @param ctx - plugin context carrying `dafeiyu` and, when composed, `pluginManager`.
 * @returns the stable-sorted structured report.
 */
export async function collectDoctorReport(ctx: Context): Promise<DoctorReport> {
  const issues: DoctorIssue[] = []

  const contributionStatuses = [...ctx.dafeiyu.status()].sort((left, right) => compareText(left.id, right.id))
  const contributions: DoctorContributionReport[] = contributionStatuses.map(status => ({
    id: status.id,
    state: status.state,
    ...status.failure === undefined ? {} : { failure: status.failure },
  }))
  for (const contribution of contributions) {
    if (contribution.state === 'failed') {
      issues.push(issueOf(
        'error',
        'contribution-failed',
        contribution.id,
        `Contribution "${contribution.id}" failed: ${contribution.failure ?? 'unknown failure'}.`,
      ))
    } else if (contribution.state === 'starting') {
      issues.push(issueOf(
        'warning',
        'contribution-starting',
        contribution.id,
        `Contribution "${contribution.id}" has not settled its activation.`,
      ))
    } else if (contribution.state === 'stopped') {
      issues.push(issueOf(
        'warning',
        'contribution-stopped',
        contribution.id,
        `Contribution "${contribution.id}" is registered but contributes nothing.`,
      ))
    }
  }

  for (const path of ctx.dafeiyu.legacyConfig()) {
    issues.push(issueOf(
      'warning',
      'legacy-capability-config',
      `dafeiyu.${path}`,
      `Removed capability switch configuration "dafeiyu.${path}" is present and ignored. `
        + 'Remove it from the profile and use each plugin row\'s own switch instead.',
    ))
  }

  const manager = ctx.get('pluginManager')
  const bundles: DoctorBundleReport[] = []
  let livePlugins: Map<string, PluginInfo> | undefined

  if (manager === undefined) {
    issues.push(issueOf(
      'warning',
      'plugin-manager-unavailable',
      'pluginManager',
      'The plugin manager is not mounted; bundle installation, selection, and enablement states are unknown.',
    ))
    for (const name of SELF_DEVELOPED_BUNDLES) {
      bundles.push({
        name,
        installed: 'unknown',
        selected: 'unknown',
        enabled: 'unknown',
        availability: 'unknown',
        healthy: false,
      })
    }
  } else {
    let infos: BundleInfo[] = []
    try {
      infos = await manager.listBundles({ names: [...SELF_DEVELOPED_BUNDLES] })
    } catch (error: unknown) {
      issues.push(issueOf(
        'error',
        'plugin-manager-read-failed',
        'pluginManager',
        `The plugin manager could not read bundle state: ${errorMessage(error)}`,
      ))
    }
    try {
      const plugins = await manager.listPlugins()
      livePlugins = new Map(plugins.map(plugin => [String(plugin.entryId), plugin]))
    } catch (error: unknown) {
      issues.push(issueOf(
        'warning',
        'plugin-inventory-read-failed',
        'pluginManager',
        `The plugin manager could not read live plugin entries: ${errorMessage(error)}`,
      ))
    }

    const byName = new Map(infos.map(info => [info.name, info]))
    for (const name of SELF_DEVELOPED_BUNDLES) {
      const info = byName.get(name)
      if (info === undefined) {
        bundles.push({
          name,
          installed: 'no',
          selected: 'unknown',
          enabled: 'no',
          availability: 'missing',
          healthy: false,
        })
        issues.push(issueOf(
          'error',
          'bundle-missing',
          name,
          `Self-developed bundle "${name}" was not reported by the plugin manager.`,
        ))
        continue
      }
      const availability = availabilityOf(info)
      const installed = availability === 'missing' ? 'no' : 'yes'
      const selected = triStateOf(info.enabled)
      let enabled: TriState = info.enabled && installed === 'yes' ? 'unknown' : 'no'
      let healthy = true
      const error = info.error === undefined
        ? undefined
        : {
          code: info.error.code,
          ...info.error.diagnostic === undefined ? {} : { diagnostic: info.error.diagnostic },
        }

      if (installed === 'no') {
        healthy = false
        issues.push(issueOf(
          'error',
          'bundle-missing',
          name,
          `Self-developed bundle "${name}" is not installed or its files cannot be read.`,
        ))
      }
      if (error !== undefined) {
        healthy = false
        if (error.code === 'bundle-requires') {
          issues.push(issueOf(
            'error',
            'bundle-dependency-blocked',
            name,
            `Bundle "${name}" is blocked by a dependency: ${error.diagnostic ?? 'a required bundle is missing or not enabled'}.`,
          ))
        } else {
          issues.push(issueOf(
            'error',
            'bundle-error',
            name,
            `Bundle "${name}" reported ${error.code}${error.diagnostic === undefined ? '' : `: ${error.diagnostic}`}.`,
          ))
        }
      }
      if (installed === 'yes' && !info.enabled) {
        healthy = false
        issues.push(issueOf(
          'warning',
          'bundle-disabled',
          name,
          `Self-developed bundle "${name}" is not selected in this profile.`,
        ))
      }
      if (installed === 'yes' && info.enabled && error === undefined) {
        const rows = [...info.rows].sort((left, right) =>
          compareText(left.rowId, right.rowId) || compareText(left.moduleName, right.moduleName))
        if (rows.length === 0) {
          healthy = false
          enabled = 'no'
          issues.push(issueOf(
            'error',
            'bundle-rows-unavailable',
            name,
            `Selected bundle "${name}" declares no readable rows.`,
          ))
        } else if (livePlugins === undefined) {
          // Without a live inventory the load state cannot be verified.
          enabled = 'unknown'
        } else {
          let allLive = true
          for (const row of rows) {
            const subject = `${name}#${row.rowId}`
            const entry = row.entryId === undefined ? undefined : livePlugins.get(String(row.entryId))
            if (entry === undefined) {
              allLive = false
              healthy = false
              issues.push(issueOf(
                'error',
                'bundle-row-missing',
                subject,
                `Row "${row.rowId}" (${row.moduleName}) of bundle "${name}" has no live plugin entry.`,
              ))
              continue
            }
            if (!entry.enabled) {
              allLive = false
              healthy = false
              issues.push(issueOf(
                'error',
                'bundle-row-disabled',
                subject,
                `Row "${row.rowId}" (${row.moduleName}) of bundle "${name}" is disabled.`,
              ))
            }
            const phase = entry.fiberPhase
            if (phase === 'failed') {
              allLive = false
              healthy = false
              issues.push(issueOf(
                'error',
                'bundle-row-failed',
                subject,
                `Row "${row.rowId}" (${row.moduleName}) of bundle "${name}" failed`
                  + (entry.diagnostic === undefined ? '.' : `: ${entry.diagnostic}`),
              ))
            } else if (phase !== 'active') {
              allLive = false
              healthy = false
              issues.push(issueOf(
                'warning',
                'bundle-row-not-active',
                subject,
                `Row "${row.rowId}" (${row.moduleName}) of bundle "${name}" is not active (phase ${String(phase)}).`,
              ))
            }
          }
          enabled = allLive ? 'yes' : 'no'
        }
      }
      bundles.push({
        name,
        installed,
        selected,
        enabled,
        availability,
        healthy,
        ...error === undefined ? {} : { error },
      })
    }
  }

  bundles.sort((left, right) => compareText(left.name, right.name))
  const sortedIssues = [...issues].sort(compareIssues)
  return {
    healthy: sortedIssues.length === 0,
    bundles,
    contributions,
    issues: sortedIssues,
  }
}

/**
 * Render a doctor report as plain readable text for `/doctor` and the tool result.
 * @param report - the shared structured report.
 * @returns a multi-line text listing health items, contributions, and issues.
 */
export function formatDoctorReport(report: DoctorReport): string {
  const lines: string[] = []
  lines.push(report.healthy
    ? 'Doctor: healthy — no issues found.'
    : `Doctor: ${String(report.issues.length)} issue(s) found.`)
  lines.push('')
  lines.push(`Bundles (${String(report.bundles.length)}):`)
  for (const bundle of report.bundles) {
    const state = bundle.healthy ? 'ok' : 'issue'
    const error = bundle.error === undefined
      ? ''
      : `; error ${bundle.error.code}${bundle.error.diagnostic === undefined ? '' : `: ${bundle.error.diagnostic}`}`
    lines.push(
      `  [${state}] ${bundle.name}: installed=${bundle.installed}, selected=${bundle.selected}, `
        + `enabled=${bundle.enabled}, availability=${bundle.availability}${error}`,
    )
  }
  lines.push('')
  lines.push(`Contributions (${String(report.contributions.length)}):`)
  if (report.contributions.length === 0) {
    lines.push('  (none registered)')
  } else {
    for (const contribution of report.contributions) {
      const failure = contribution.failure === undefined ? '' : `: ${contribution.failure}`
      lines.push(`  [${contribution.state}] ${contribution.id}${failure}`)
    }
  }
  lines.push('')
  if (report.issues.length === 0) {
    lines.push('Issues: none.')
  } else {
    lines.push(`Issues (${String(report.issues.length)}):`)
    for (const issue of report.issues) {
      lines.push(`  [${issue.severity}] ${issue.code} (${issue.subject}): ${issue.message}`)
    }
  }
  return lines.join('\n')
}
