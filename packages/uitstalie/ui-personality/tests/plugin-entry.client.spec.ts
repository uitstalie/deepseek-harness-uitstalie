/**
 * The browser entry registers the personality page on the bundle configuration slot keyed by the
 * self-developed bundle package, registers no Settings section, and restores the page and its
 * accepted form state after disable and re-enable.
 */

import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { stubConfigForm, TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { PersonalityBundlePage } from '../src/client/PersonalityBundlePage.tsx'
import { apply, inject } from '../src/client/index.ts'
import type { PersonalityBundlePageInjected } from '../src/client/PersonalityBundlePage.tsx'
import type { PersonaCardRowConfig } from '../src/client/settings.ts'

function faceOf(entry: StoredEntry | undefined): PersonalityBundlePageInjected {
  const face = entry?.inject?.() as Partial<PersonalityBundlePageInjected> | undefined
  if (face === undefined || face.actions === undefined || face.hooks?.personaCard === undefined
    || typeof face.tPersonaCard !== 'function') {
    throw new Error('expected the personality bundle page face')
  }
  return face as PersonalityBundlePageInjected
}

it('registers on the personality bundle page, not Settings, and restores the form after disable and re-enable', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('zh')
  ctx.provide('locale', locale)
  const form = stubConfigForm<PersonaCardRowConfig>()
  form.publish({
    status: 'ready',
    value: { active: 'xiaojingyu', maxBytes: 4096 },
    revision: 4,
    writable: true,
  })
  ctx.provide('configForms', { get: (name: string) => name === 'persona-card' ? form.scope : undefined } as never)
  const remote = {
    readOutputStyle: vi.fn(),
    saveOutputStyle: vi.fn(),
    readWritingRules: vi.fn(),
    applyWritingRules: vi.fn(),
  }
  new TestRemote(ctx, { personality: remote })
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
  expect(entry?.options.key).toBe('@deepseek-ai/dsh-uitstalie-personality')
  expect(entry?.component).toBe(PersonalityBundlePage)
  expect(slots.entries('settings.section')).toEqual([])

  const face = faceOf(entry)
  expect(face.hooks.outputStyle.getSnapshot().slots.ordinary.status).toBe('idle')
  expect(face.hooks.writingRules.getSnapshot().status).toBe('idle')
  expect(face.hooks.personaCard.getSnapshot()).toMatchObject({
    available: true, writable: true, dirty: false, values: { active: 'xiaojingyu', maxBytes: '4096' },
  })
  face.actions.personaCard.edit('active', 'other-card')
  expect(face.hooks.personaCard.getSnapshot()).toMatchObject({ dirty: true, values: { active: 'other-card' } })
  await face.actions.personaCard.save()
  expect(form.mutate).toHaveBeenCalledWith([{ op: 'set', path: ['active'], value: 'other-card' }], 4)

  await first.dispose()
  expect(slots.entries('plugins.bundle.config')).toEqual([])

  const second = await ctx.plugin({ inject: [...inject], apply }).await()
  const [restored] = slots.entries('plugins.bundle.config')
  expect(restored?.options.key).toBe('@deepseek-ai/dsh-uitstalie-personality')
  expect(faceOf(restored).hooks.personaCard.getSnapshot()).toMatchObject({
    available: true, writable: true, dirty: false, values: { active: 'xiaojingyu', maxBytes: '4096' },
  })
  await second.dispose()
  expect(slots.entries('plugins.bundle.config')).toEqual([])
})
