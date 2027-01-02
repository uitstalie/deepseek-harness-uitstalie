/**
 * The model-facing tools of the workspace toolset.
 *
 * Every tool is scoped to the calling session's workspace and is visible to
 * every agent in it, so an ordinary workspace session and the super agent use
 * the same read contract. Mutating actions check the caller's role inside the
 * tool: dispatching and cross-workspace mutations require the super agent,
 * while the target session may report on its own task.
 * @module @deepseek-ai/dsh-workspace-tools/tools
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { workspaceArtifactsTool } from './artifacts.ts'
import { askUserQuestionPlusTool } from './ask.ts'
import { workspaceContextTool } from './context.ts'
import { workspaceJudgmentTool } from './judgment.ts'
import { MessageQueueCoordinator, workspaceMessageTool } from './messages.ts'
import { workspaceOverviewTool } from './overview.ts'
import { readInputsTool } from './read-inputs.ts'
import { workspaceRecordsTool } from './projects.ts'
import { workspaceSessionsTool } from './sessions.ts'
import { workspaceTasksTool } from './tasks.ts'
import { BoundWorkRegistry } from './stop-scope.ts'
import { DEFAULT_BOUND_WORK_WINDOW_MS } from './defaults.ts'
import type { WorkspaceToolOptions } from './defaults.ts'
import {
  actionTools,
  WORKSPACE_MESSAGE_SPLITS,
  WORKSPACE_SESSIONS_SPLITS,
  WORKSPACE_TASKS_SPLITS,
} from './split.ts'

/**
 * Build the workspace toolset for one root agent.
 * @param ctx - context carrying the store, session-query, filesystem, and registry.
 * @param options - governance limits and windows; omitted fields take design defaults.
 * @param queue - per-target queue mutation serializer shared with the flusher.
 * @returns the tools, in registration order.
 */
export function workspaceTools(
  ctx: Context,
  options: WorkspaceToolOptions = {},
  queue: MessageQueueCoordinator = new MessageQueueCoordinator(),
): readonly ToolDefinition[] {
  if (options.taskmanagerMounted === true) return [
    { ...workspaceRecordsTool(ctx), minRole: 'subagent' },
    { ...askUserQuestionPlusTool(ctx), minRole: 'subagent' },
  ]
  const boundWork = new BoundWorkRegistry(ctx, {
    windowMs: options.boundWorkWindowMs ?? DEFAULT_BOUND_WORK_WINDOW_MS,
  })
  ctx.effect(() => () => { boundWork.dispose() }, 'workspace-tools: bound work')
  const sessions = workspaceSessionsTool(ctx, { ...options, boundWork })
  const tasks = workspaceTasksTool(ctx)
  const message = workspaceMessageTool(ctx, options, queue)
  const composite = (tool: ToolDefinition): ToolDefinition => ({ ...tool, minRole: 'subagent' })
  return [
    ...actionTools(sessions, WORKSPACE_SESSIONS_SPLITS),
    ...actionTools(tasks, WORKSPACE_TASKS_SPLITS),
    ...actionTools(message, WORKSPACE_MESSAGE_SPLITS),
    composite(sessions),
    composite(tasks),
    composite(message),
    { ...workspaceArtifactsTool(ctx), minRole: 'subagent' },
    { ...askUserQuestionPlusTool(ctx), minRole: 'subagent' },
    { ...workspaceContextTool(ctx), minRole: 'subagent' },
    { ...workspaceOverviewTool(ctx), minRole: 'subagent' },
    { ...workspaceRecordsTool(ctx), minRole: 'subagent' },
    ...options.provideReadInputs === false ? [] : [{ ...readInputsTool(ctx), minRole: 'super' as const }],
    // A judgment is the agent's own explicit act, so it is a tool rather than a
    // hook: only the composing agent can say what it decided and why.
    { ...workspaceJudgmentTool(ctx), minRole: 'subagent' },
  ]
}
