/** The sidebar reads the Workspace navigation service through its published contract, without a cast. */
import { Context } from '@deepseek-ai/cordis'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { UiWorkspace } from '@deepseek-ai/dsh-client-navigation/client'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'

describe('ui-sidebar Workspace navigation service type', () => {
  it('reads and calls the service through the contract', () => {
    const ctx = new Context()
    const startSession = vi.fn()
    ctx.provide('uiWorkspace', { startSession } as never)
    const navigation = ctx.get('uiWorkspace')
    expectTypeOf(navigation).toEqualTypeOf<UiWorkspace | undefined>()
    expect(navigation).toBeDefined()
    navigation?.startSession('workspace' as WorkspaceId)
    expect(startSession).toHaveBeenCalledExactlyOnceWith('workspace')
  })

  it('rejects a service without startSession at compile time', () => {
    const openSession = vi.fn()
    // @ts-expect-error uiWorkspace must provide startSession; the published contract types the service.
    const incomplete: UiWorkspace = { openSession }
    expect(incomplete).toEqual({ openSession })
  })
})
