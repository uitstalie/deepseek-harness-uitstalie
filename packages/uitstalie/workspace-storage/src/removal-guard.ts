/**
 * Active workspace work that blocks removal of the external workspace plugin bundle.
 *
 * Running Sessions are read from the live Agent and Workspace registries. Dispatch
 * tasks are durable files under the active records root; an unreadable or
 * unrecognized task record fails closed because removal cannot prove it inactive.
 * @module @deepseek-ai/dsh-workspace-storage/removal-guard
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-workspace'
import { resolveWorkspaceStorageMode } from './workspace-storage-dual.ts'
import { LEGACY_RECORDS_ROOT, WORKSPACE_RECORDS_ROOT, homePath } from './workspace-storage.ts'

/** Package name of the removable bundle whose removal these guards protect. */
export const WORKSPACE_BUNDLE_PACKAGE = '@deepseek-ai/dsh-uitstalie-workspace'

const TASK_STATUSES = new Set(['pending', 'in_progress', 'waiting_review', 'done', 'blocked', 'cancelled'])
const ACTIVE_TASK_STATUSES = new Set(['pending', 'in_progress', 'waiting_review', 'blocked'])

function tasksRoot(home: string): string {
  return homePath(home, resolveWorkspaceStorageMode(process.env) === 'unified' ? WORKSPACE_RECORDS_ROOT : LEGACY_RECORDS_ROOT)
}

function directoryEntries(path: string): readonly string[] {
  try {
    return readdirSync(path, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

function taskFiles(directory: string): readonly string[] {
  try {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
      entry.isFile() && entry.name.endsWith('.json') ? [entry.name] : [])
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

/**
 * List the active workspace Sessions and dispatch tasks that block removing the workspace bundle.
 * @param ctx - context carrying optional live Workspace and Agent registries.
 * @param home - Harness home owning the durable task records.
 * @returns Human-readable blocker descriptions; empty when removal may proceed.
 */
export function workspaceRemovalBlockers(ctx: Context, home: string): readonly string[] {
  const blockers: string[] = []
  const registry = ctx.get('workspaceRegistry')
  const agents = ctx.get('agents')
  if (registry !== undefined && agents !== undefined) {
    const running = new Set(agents.list().filter(agent => agent.status === 'running').map(agent => String(agent.id)))
    if (running.size > 0) {
      for (const workspace of registry.list()) {
        for (const sessionId of workspace.sessionIds) {
          if (running.has(String(sessionId))) {
            blockers.push(`workspace session ${String(sessionId)} in "${workspace.title}" is running`)
          }
        }
      }
    }
  }
  const root = tasksRoot(home)
  for (const workspaceId of directoryEntries(root)) {
    const directory = join(root, workspaceId, 'tasks')
    for (const file of taskFiles(directory)) {
      const path = join(directory, file)
      try {
        if (!statSync(path).isFile()) continue
        const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
        const status = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
          ? (raw as { status?: unknown }).status
          : undefined
        const taskId = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
          ? (raw as { taskId?: unknown }).taskId
          : undefined
        if (typeof status !== 'string' || !TASK_STATUSES.has(status)) {
          blockers.push(`workspace task record ${path} has no recognized status`)
          continue
        }
        if (ACTIVE_TASK_STATUSES.has(status)) {
          blockers.push(`dispatch task ${typeof taskId === 'string' ? taskId : file} in workspace ${workspaceId} is ${status}`)
        }
      } catch (error: unknown) {
        blockers.push(`workspace task record ${path} is unreadable: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  return blockers
}
