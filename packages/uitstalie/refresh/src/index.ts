/**
 * FWK refresh: the workspace-only `refresh` agent tool.
 *
 * It registers one tool with actions `scan`, `propose`, and `apply` through the
 * generic dafeiyu organizer. It manages only the caller's current workspace:
 * `.dsh` rules and skills from store-atom and current `.dsh/projects/terms.md`
 * entries from workspace-tools. It never addresses `$DSH_HOME/memory`, archive
 * files, or audit files as targets. The tool and its in-memory candidates follow
 * this plugin row's load/unload lifecycle.
 * @module @deepseek-ai/dsh-refresh
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Contribution } from '@deepseek-ai/dsh-dafeiyu'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-store-atom'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-workspace-tools'
import {
  createRefreshTool,
  DEFAULT_REFRESH_CANDIDATE_TTL_MS,
} from '@deepseek-ai/dsh-refresh-core'
import { createWorkspaceRefreshAdapter } from './adapter.ts'

export const name = 'refresh'

/** Services needed to register the tool; domain services are read optionally per call. */
export const inject = ['dafeiyu', 'tools']

/** Refresh plugin configuration. */
export interface Config {
  /** Lifetime of an in-memory candidate in milliseconds; default ten minutes. */
  candidateTtlMs?: number
}

/** Schemastery schema for the refresh plugin row. */
export const Config: z<Config> = z.object({
  candidateTtlMs: z.number().step(1).min(1).default(DEFAULT_REFRESH_CANDIDATE_TTL_MS),
})

export { TERM_REF_PREFIX, createWorkspaceRefreshAdapter, termRef } from './adapter.ts'

/**
 * Register the `refresh` agent tool and its candidate store lifecycle.
 * @param ctx - plugin context carrying the organizer and tool registry.
 * @param config - candidate TTL configuration.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const handle = createRefreshTool(ctx, {
    name: 'refresh',
    description:
      'Maintain the knowledge used from the caller\'s current workspace by retiring obsolete managed entries. '
      + 'Actions: `scan` lists active rules, skills, and terms read-only with stable references, versions, content digests, '
      + 'effective times, summaries, and per-domain availability; `propose` validates host session-event evidence for retiring '
      + 'one scanned target and returns an opaque single-use candidate id with an exact preview; `apply` conditionally retires '
      + 'selected candidate ids after archiving the original, writing an immutable audit trail and reporting per-item '
      + 'retired/stale/failed/not_attempted. It never accepts raw paths, wildcards, parent segments, or another workspace, '
      + 'never edits or rewrites text, never touches global memory or archives/audits as targets, and never retires rules, skills, '
      + 'conventions, or preferences on tool observation or model judgment alone. `doctor` remains separate and read-only.',
    adapterFor: (context, session, workspace) => createWorkspaceRefreshAdapter(context, session, workspace),
    requireWorkspaceForScan: true,
    engineOptions: { candidateTtlMs: config.candidateTtlMs ?? DEFAULT_REFRESH_CANDIDATE_TTL_MS },
  })
  ctx.effect(() => () => { handle.dispose() }, 'refresh.candidates()')
  const registration = ctx.dafeiyu.register({
    id: 'refresh',
    create: (): Contribution => ({
      tools: () => [{ ...handle.tool, minRole: 'agent' }],
      dispose: () => { handle.dispose() },
    }),
  })
  ctx.effect(() => registration, 'refresh.register()')
}
