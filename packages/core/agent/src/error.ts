/** Failures raised at the Agent boundary. */
import { HarnessError } from '@deepseek-ai/dsh-llm'

/**
 * The Agent already owns active work, so a maintenance task or turn-driving
 * wake was refused. Callers route on this type; the message stays
 * human-readable and is not a contract.
 */
export class AgentBusyError extends HarnessError {
  /** @param agentId - Agent that owns the active work. */
  constructor(readonly agentId: string) {
    super(`agent "${agentId}" already has active work`, 'AGENT_BUSY')
  }
}
