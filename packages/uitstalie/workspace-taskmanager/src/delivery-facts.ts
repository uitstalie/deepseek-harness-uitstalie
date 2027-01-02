/**
 * Optional read-only delivery facts for the operating overview.
 *
 * A provider reports the branch, HEAD, ahead/behind counts, and dirty and
 * untracked file counts of one workspace root. A missing provider, a non-git
 * root, a failed command, or a timeout reports every field as `unknown`; it
 * never reports `clean`. The built-in provider runs only read-only git queries
 * with optional index locks disabled, so reading facts never commits, pushes,
 * fetches, stages, or rewrites checkout files.
 * @module @deepseek-ai/dsh-workspace-tools/delivery-facts
 */

import { execFile } from 'node:child_process'
import type { Context } from '@deepseek-ai/cordis'

/** One counted delivery fact: a known integer count or the literal `unknown`. */
export type DeliveryFactCount = number | 'unknown'

/** Read-only delivery facts of one workspace root. */
export interface DeliveryFacts {
  /** Whether the facts came from a successful provider read. */
  readonly status: 'known' | 'unknown'
  /** Provider identity that answered, or `none`. */
  readonly provider: string
  /** Current branch name, or `unknown`. */
  readonly branch: string
  /** Current HEAD commit, or `unknown`. */
  readonly head: string
  /** Commits ahead of upstream, or `unknown`. */
  readonly ahead: DeliveryFactCount
  /** Commits behind upstream, or `unknown`. */
  readonly behind: DeliveryFactCount
  /** Count of tracked dirty entries, or `unknown`. */
  readonly dirty: DeliveryFactCount
  /** Count of untracked entries, or `unknown`. */
  readonly untracked: DeliveryFactCount
  /** Why the facts are unknown or partial, when applicable. */
  readonly reason?: string
}

/** One read-only delivery-facts provider. */
export interface DeliveryFactsProvider {
  /** Stable provider identity. */
  readonly id: string
  /**
   * Read the delivery facts of one workspace root.
   * @param root - canonical workspace root.
   * @param signal - cancellation signal.
   * @returns known or unknown facts; failures must return unknown, not throw.
   */
  read(root: string, signal?: AbortSignal): Promise<DeliveryFacts>
}

/** Registry and read surface of delivery-facts providers. */
export interface WorkspaceDeliveryFactsService {
  /**
   * Register one provider; the returned disposer removes it.
   * @param provider - provider to register.
   * @returns disposer for this registration.
   */
  register(provider: DeliveryFactsProvider): () => void
  /**
   * Read facts from the first provider that answers known, else the last unknown.
   * @param root - canonical workspace root.
   * @param signal - cancellation signal.
   * @returns the facts; never throws on provider failure.
   */
  read(root: string, signal?: AbortSignal): Promise<DeliveryFacts>
}

declare module '@deepseek-ai/cordis' {
  /** Read-only delivery-facts providers mounted by the workspace toolset. */
  interface Context {
    workspaceDeliveryFacts: WorkspaceDeliveryFactsService
  }
}

/** Default timeout for one read-only git command: three seconds. */
export const DEFAULT_GIT_FACTS_TIMEOUT_MS = 3000

/**
 * Build the unknown-facts value.
 * @param provider - provider identity.
 * @param reason - why facts are unknown.
 * @returns every field marked `unknown`.
 */
export function unknownDeliveryFacts(provider: string, reason: string): DeliveryFacts {
  return {
    status: 'unknown',
    provider,
    branch: 'unknown',
    head: 'unknown',
    ahead: 'unknown',
    behind: 'unknown',
    dirty: 'unknown',
    untracked: 'unknown',
    reason,
  }
}

/**
 * Build the built-in git provider.
 * @param options - git executable, timeout, and host environment override.
 * @returns a read-only git provider.
 */
export function createGitDeliveryFactsProvider(
  options: {
    readonly gitPath?: string
    readonly timeoutMs?: number
    readonly env?: NodeJS.ProcessEnv
  } = {},
): DeliveryFactsProvider {
  const gitPath = options.gitPath ?? 'git'
  const timeoutMs = options.timeoutMs ?? DEFAULT_GIT_FACTS_TIMEOUT_MS
  const env = { ...process.env, ...options.env, GIT_OPTIONAL_LOCKS: '0' }
  async function git(root: string, args: readonly string[], signal?: AbortSignal): Promise<string> {
    return await new Promise<string>((resolve, reject) => {
      execFile(gitPath, ['-C', root, ...args], {
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
        encoding: 'utf8',
        env,
        ...signal === undefined ? {} : { signal },
      }, (error, stdout) => {
        if (error !== null) {
          reject(error)
          return
        }
        resolve(stdout)
      })
    })
  }
  return {
    id: 'git',
    async read(root: string, signal?: AbortSignal): Promise<DeliveryFacts> {
      try {
        const branch = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'], signal)).trim()
        const head = (await git(root, ['rev-parse', 'HEAD'], signal)).trim()
        const status = await git(root, ['status', '--porcelain=v1', '--untracked-files=all'], signal)
        let ahead: DeliveryFactCount = 'unknown'
        let behind: DeliveryFactCount = 'unknown'
        try {
          const counts = (await git(root, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'], signal)).trim()
          const [left, right] = counts.split(/\s+/u)
          if (left !== undefined && right !== undefined && /^\d+$/u.test(left) && /^\d+$/u.test(right)) {
            ahead = Number(left)
            behind = Number(right)
          }
        } catch (_noUpstream: unknown) {
          // A repository without an upstream reports ahead/behind as unknown while keeping the other known facts.
        }
        let dirty = 0
        let untracked = 0
        for (const line of status.split('\n')) {
          if (line.length < 2) continue
          if (line.startsWith('??')) untracked += 1
          else dirty += 1
        }
        return {
          status: 'known',
          provider: 'git',
          branch: branch === '' ? 'unknown' : branch,
          head: head === '' ? 'unknown' : head,
          ahead,
          behind,
          dirty,
          untracked,
        }
      } catch (error: unknown) {
        return unknownDeliveryFacts('git', error instanceof Error ? error.message : String(error))
      }
    },
  }
}

/**
 * Build the delivery-facts service.
 * @returns an empty provider registry.
 */
export function createDeliveryFactsService(): WorkspaceDeliveryFactsService {
  const providers: DeliveryFactsProvider[] = []
  return {
    register(provider: DeliveryFactsProvider): () => void {
      providers.push(provider)
      return () => {
        const index = providers.indexOf(provider)
        if (index >= 0) providers.splice(index, 1)
      }
    },
    async read(root: string, signal?: AbortSignal): Promise<DeliveryFacts> {
      if (providers.length === 0) {
        return unknownDeliveryFacts('none', 'no read-only delivery-facts provider is registered')
      }
      let last: DeliveryFacts | undefined
      for (const provider of [...providers]) {
        try {
          const value = await provider.read(root, signal)
          if (value.status === 'known') return value
          last = value
        } catch (error: unknown) {
          last = unknownDeliveryFacts(provider.id, error instanceof Error ? error.message : String(error))
        }
      }
      return last ?? unknownDeliveryFacts('none', 'no read-only delivery-facts provider answered')
    },
  }
}

/**
 * Read delivery facts for one root from the mounted service, never throwing.
 * @param ctx - context that may carry the delivery-facts service.
 * @param root - canonical workspace root.
 * @param signal - cancellation signal.
 * @returns the facts, or unknown facts when the service is absent or fails.
 */
export async function resolveDeliveryFacts(
  ctx: Context,
  root: string,
  signal?: AbortSignal,
): Promise<DeliveryFacts> {
  const service = ctx.get('workspaceDeliveryFacts')
  if (service === undefined) {
    return unknownDeliveryFacts('none', 'no read-only delivery-facts provider is mounted')
  }
  try {
    return await service.read(root, signal)
  } catch (error: unknown) {
    return unknownDeliveryFacts('none', error instanceof Error ? error.message : String(error))
  }
}
