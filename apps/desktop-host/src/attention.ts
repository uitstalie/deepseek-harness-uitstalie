/** Classify Host session events into the four desktop attention signals. */
import type { Context } from '@deepseek-ai/cordis'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'

/** One classified signal delivered to Electron; identifiers only, never task state. */
export interface DesktopAttentionEvent {
  readonly category: 'turnComplete' | 'needsInput' | 'crossSession' | 'failure'
  readonly sessionId?: string
  readonly taskId?: string
  readonly decisionId?: string
}

/** Tool calls that stop the turn until the person answers or confirms. */
const INPUT_TOOLS = new Set(['ask_user_question', 'request_user_input'])

/**
 * Map one Session event to a desktop attention signal.
 * @param session - owning session; subagent sessions stay silent.
 * @param event - the appended session event.
 * @returns the classified signal, or undefined when the event is not one of the four classes.
 */
export function classifyAttentionEvent(
  session: Session,
  event: SessionEvent,
): DesktopAttentionEvent | undefined {
  if ((session.header.delegationDepth ?? 0) > 0) return undefined
  const sessionId = String(session.id)
  // Approval requests are a plugin-declared session event; compare as text so
  // this classifier does not depend on that package's declaration merging.
  if ((event.type as string) === 'approval/asked') return { category: 'needsInput', sessionId }
  switch (event.type) {
    case 'turn/end':
      return event.data.reason.kind === 'error'
        ? { category: 'failure', sessionId }
        : { category: 'turnComplete', sessionId }
    case 'tool/call':
      return INPUT_TOOLS.has(event.data.name) ? { category: 'needsInput', sessionId } : undefined
    case 'user/message': {
      // Workspace deliveries enter the target session as user messages with a
      // stable bracket marker; plain user prompts stay silent.
      const first = event.data.content.find(block => block.type === 'text')
      const text = first?.type === 'text' ? first.text : ''
      return text.startsWith('[workspace_message]') || text.startsWith('[task-report]')
        ? { category: 'crossSession', sessionId }
        : undefined
    }
    default:
      return undefined
  }
}

/**
 * Subscribe the Host to attention signals and forward them to Electron.
 * @param ctx - Host context owning session events.
 * @param publish - private IPC delivery of one signal.
 * @returns the disposer that detaches the subscription.
 */
export function installDesktopAttention(ctx: Context, publish: (event: DesktopAttentionEvent) => void): () => void {
  const listener = (session: Session, event: SessionEvent): void => {
    const signal = classifyAttentionEvent(session, event)
    if (signal === undefined) return
    try { publish(signal) }
    catch (error) { console.warn('desktop attention: delivery failed', error) }
  }
  return ctx.on('session/event', listener)
}
