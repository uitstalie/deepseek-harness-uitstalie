/**
 * The browser entry registers the memory form on the memory bundle's configuration page, withdraws
 * it when the bundle row is disposed, and restores it with the form's accepted state when enabled.
 */

import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import { expect, it, onTestFinished } from 'vitest'
import { MemorySection } from '../src/client/MemorySection.tsx'
import { apply, inject } from '../src/client/index.ts'
import type { MemoryRowConfig } from '../src/client/settings.ts'
import type { MemorySectionInjected } from '../src/client/MemorySection.tsx'

function faceOf(entry: StoredEntry | undefined): MemorySectionInjected {
  const face = entry?.inject?.() as Partial<MemorySectionInjected> | undefined
  if (face === undefined || typeof face.actions?.edit !== 'function' || face.hooks?.snapshot === undefined || typeof face.t !== 'function') {
    throw new Error('expected the memory bundle page face')
  }
  return face as MemorySectionInjected
}

it('registers on the memory bundle page, not Settings, and restores the form after disable and re-enable', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('zh')
  ctx.provide('locale', locale)
  const form = stubConfigForm<MemoryRowConfig>()
  form.publish({
    status: 'ready',
    value: { detail: 6, brief: 16, forget: 21, sessions: 10, maxBytes: 4096 },
    revision: 3,
    writable: true,
  })
  ctx.provide('configForms', { get: (name: string) => name === 'memory' ? form.scope : undefined } as never)
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({
    name: 'root',
    children: {
      'plugins.bundle.config': { kind: 'keyed', scope: 'root' },
      'settings.section': { kind: 'list', scope: 'root' },
    },
  } as never, () => null)

  const first = await ctx.plugin({ inject: [...inject], apply }).await()
  const [entry] = slots.entries('plugins.bundle.config')
  expect(entry?.options.key).toBe('@deepseek-ai/dsh-uitstalie-memory')
  expect(entry?.component).toBe(MemorySection)
  expect(slots.entries('settings.section')).toEqual([])

  const face = faceOf(entry)
  expect(face.hooks.snapshot.getSnapshot()).toMatchObject({
    available: true, writable: true, dirty: false, values: { sessions: '10', detail: '6' },
  })
  face.actions.edit('sessions', '3')
  expect(face.hooks.snapshot.getSnapshot()).toMatchObject({ dirty: true, values: { sessions: '3' } })

  await first.dispose()
  expect(slots.entries('plugins.bundle.config')).toEqual([])

  const second = await ctx.plugin({ inject: [...inject], apply }).await()
  const [restored] = slots.entries('plugins.bundle.config')
  expect(restored?.options.key).toBe('@deepseek-ai/dsh-uitstalie-memory')
  expect(faceOf(restored).hooks.snapshot.getSnapshot()).toMatchObject({
    available: true, writable: true, dirty: false, values: { sessions: '10' },
  })
  await second.dispose()
  expect(slots.entries('plugins.bundle.config')).toEqual([])
})
