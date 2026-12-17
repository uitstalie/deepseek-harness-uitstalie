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
  {
    create: () => new WorkspaceScopeError('actionable explanation', 'WORKSPACE_NOT_REGISTERED'),
    code: 'WORKSPACE_NOT_REGISTERED',
    name: 'WorkspaceScopeError',
  },
  {
    create: () => new WorkspaceRecordError('actionable explanation', 'WORKSPACE_RECORD_CORRUPT'),
    code: 'WORKSPACE_RECORD_CORRUPT',
    name: 'WorkspaceRecordError',
  },
  {
    create: () => new WorkspaceArtifactError('actionable explanation', 'ARTIFACT_TOO_LARGE'),
    code: 'ARTIFACT_TOO_LARGE',
    name: 'WorkspaceArtifactError',
  },
  {
    create: () => new WorkspaceIntentError('actionable explanation', 'INTENT_ALIGNMENT_UNSATISFIED'),
    code: 'INTENT_ALIGNMENT_UNSATISFIED',
    name: 'WorkspaceIntentError',
  },
  {
    create: () => new WorkspaceMessageError('actionable explanation', 'WORKSPACE_MESSAGE_FORBIDDEN'),
    code: 'WORKSPACE_MESSAGE_FORBIDDEN',
    name: 'WorkspaceMessageError',
  },
  {
    create: () => new WorkspaceSessionError('actionable explanation', 'WORKSPACE_SESSION_TURN_LIMIT'),
    code: 'WORKSPACE_SESSION_TURN_LIMIT',
    name: 'WorkspaceSessionError',
  },
  {
    create: () => new WorkspaceQuestionError('actionable explanation', 'WORKSPACE_QUESTION_FORWARDED'),
    code: 'WORKSPACE_QUESTION_FORWARDED',
    name: 'WorkspaceQuestionError',
  },
  {
    create: () => new WorkspaceTaskError('actionable explanation', 'WORKSPACE_TASK_TRANSITION'),
    code: 'WORKSPACE_TASK_TRANSITION',
    name: 'WorkspaceTaskError',
  },
  {
    create: () => new WorkspaceStorageError('actionable explanation', 'WORKSPACE_STORAGE_DIVERGED'),
    code: 'WORKSPACE_STORAGE_DIVERGED',
    name: 'WorkspaceStorageError',
  },
] as const

test('every refusal keeps its message, code, and class name', () => {
  for (const refusal of refusals) {
    const created = refusal.create()

    expect(created).toBeInstanceOf(HarnessError)
    expect(created).toBeInstanceOf(Error)
    expect(created.message).toBe('actionable explanation')
    expect(created.code).toBe(refusal.code)
    expect(created.name).toBe(refusal.name)
  }
})
