/**
 * Move a workspace's closed decisions into their monthly segments.
 *
 * Usage (from the repository root):
 *
 *     pnpm exec tsx packages/uitstalie/workspace-tools/scripts/workspace-decisions-segment.ts \
 *       --workspace <id> [--home <dir>] [--resident <n>] [--ttl-days <n>]
 *
 * `--home` defaults to `$DSH_HOME` (or `~/.dsh`); `--resident` and `--ttl-days`
 * default to the plugin's bounds (seven closed rows, seven days). The run is a
 * maintenance step a person starts, not a background pass: the ledger belongs to
 * the workspace that is writing it, and reading it out from under a live writer
 * is what the write lease is for. A second run against the same ledger moves
 * nothing.
 *
 * @module @deepseek-ai/dsh-workspace-tools/scripts/workspace-decisions-segment
 */

import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { Context } from '@deepseek-ai/cordis'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { createDshStore } from '@deepseek-ai/dsh-store-atom/src/api.ts'
import { DEFAULT_DECISION_POINTER_TTL_DAYS, DEFAULT_RESIDENT_CLOSED_DECISIONS } from '../src/decision-policy.ts'
import { segmentDecisionLedger } from '../src/decision-archive.ts'

/** Print the usage line and exit. */
function usage(): never {
  console.error(
    'usage: workspace-decisions-segment.ts --workspace <id> [--home <dir>] [--resident <n>] [--ttl-days <n>]',
  )
  process.exit(2)
}

/**
 * Read one numeric flag.
 * @param args - remaining arguments.
 * @param flag - flag name, with its leading dashes.
 * @param fallback - value when the flag is absent.
 * @returns the parsed value.
 * @throws when the flag carries no non-negative integer.
 */
function numberFlag(args: readonly string[], flag: string, fallback: number): number {
  const index = args.indexOf(flag)
  if (index === -1) return fallback
  const raw = args[index + 1]
  const value = raw === undefined ? Number.NaN : Number(raw)
  if (!Number.isInteger(value) || value < 0) {
    console.error(`${flag} needs a non-negative integer, got ${JSON.stringify(raw)}`)
    process.exit(2)
  }
  return value
}

const args = process.argv.slice(2)
const workspaceIndex = args.indexOf('--workspace')
const workspaceId = workspaceIndex === -1 ? undefined : args[workspaceIndex + 1]
if (workspaceId === undefined || workspaceId === '') usage()
const homeIndex = args.indexOf('--home')
const home = homeIndex === -1 ? resolveDshHome() : args[homeIndex + 1]
if (home === undefined) usage()

// The store resolves its global root from `$DSH_HOME` on first use, so a flag
// takes effect before the context opens it.
process.env['DSH_HOME'] = home
const ctx = new Context()
await ctx.plugin(LocalFileSystem, { cwd: home })
ctx.provide('dshStore', createDshStore(ctx, false))
try {
  const result = await segmentDecisionLedger(ctx, workspaceId, {
    policy: {
      residentClosedRows: numberFlag(args, '--resident', DEFAULT_RESIDENT_CLOSED_DECISIONS),
      pointerTtlDays: numberFlag(args, '--ttl-days', DEFAULT_DECISION_POINTER_TTL_DAYS),
    },
  })
  console.log(JSON.stringify({ home, workspace: workspaceId, ...result }, undefined, 2))
} finally {
  await ctx.fiber.dispose()
}
