/**
 * Stable failure codes of the workspace toolset: every refusal class is a
 * HarnessError that keeps its own name, code, and actionable message.
 */
import { expect, test } from 'vitest'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  WorkspaceArtifactError,
  WorkspaceIntentError,
  WorkspaceMessageError,
  WorkspaceQuestionError,
  WorkspaceRecordError,
  WorkspaceScopeError,
  WorkspaceSessionError,
  WorkspaceStorageError,
  WorkspaceTaskError,
} from '../src/errors.ts'

const refusals = [
  { Error: WorkspaceScopeError, code: 'WORKSPACE_NOT_REGISTERED', name: 'WorkspaceScopeError' },
  { Error: WorkspaceRecordError, code: 'WORKSPACE_RECORD_CORRUPT', name: 'WorkspaceRecordError' },
  { Error: WorkspaceArtifactError, code: 'ARTIFACT_TOO_LARGE', name: 'WorkspaceArtifactError' },
  { Error: WorkspaceIntentError, code: 'INTENT_ALIGNMENT_UNSATISFIED', name: 'WorkspaceIntentError' },
  { Error: WorkspaceMessageError, code: 'WORKSPACE_MESSAGE_FORBIDDEN', name: 'WorkspaceMessageError' },
  { Error: WorkspaceSessionError, code: 'WORKSPACE_BUDGET_EXCEEDED', name: 'WorkspaceSessionError' },
  { Error: WorkspaceQuestionError, code: 'WORKSPACE_QUESTION_FORWARDED', name: 'WorkspaceQuestionError' },
  { Error: WorkspaceTaskError, code: 'WORKSPACE_TASK_TRANSITION', name: 'WorkspaceTaskError' },
  { Error: WorkspaceStorageError, code: 'WORKSPACE_STORAGE_DIVERGED', name: 'WorkspaceStorageError' },
] as const

test('every refusal keeps its message, code, and class name', () => {
  for (const refusal of refusals) {
    const created = new refusal.Error('actionable explanation', refusal.code)

    expect(created).toBeInstanceOf(HarnessError)
    expect(created).toBeInstanceOf(Error)
    expect(created.message).toBe('actionable explanation')
    expect(created.code).toBe(refusal.code)
    expect(created.name).toBe(refusal.name)
  }
})
