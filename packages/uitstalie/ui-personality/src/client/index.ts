/**
 * The personality settings pages' browser plugin: mounts the personality Remote
 * namespace, registers the output-style and writing-rules copy dictionaries,
 * and contributes both pages to the settings section seat.
 *
 * The Remote entry is mounted rather than declared in `inject`: the namespace
 * exists only after this apply's own `$mount`, so a module-level requirement
 * would wait forever on a service only this plugin can provide. A runtime that
 * already provides the namespace is left alone instead of mounting a second
 * copy.
 * @module @deepseek-ai/dsh-client-ui-personality/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the shell's SlotMap merge (the 'settings.section' entry).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the ctx.remote merge and the ClientRemote method types.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import personalityRemote from '@deepseek-ai/dsh-personality/remote'
import { OutputStyleSection } from './OutputStyleSection.tsx'
import type { OutputStyleSectionInjected } from './OutputStyleSection.tsx'
import { WritingRulesSection } from './WritingRulesSection.tsx'
import type { WritingRulesSectionInjected } from './WritingRulesSection.tsx'
import {
  deOutputStyle,
  deWritingRules,
  enOutputStyle,
  enWritingRules,
  esOutputStyle,
  esWritingRules,
  frOutputStyle,
  frWritingRules,
  jaOutputStyle,
  jaWritingRules,
  ptOutputStyle,
  ptWritingRules,
  ruOutputStyle,
  ruWritingRules,
  zhOutputStyle,
  zhWritingRules,
  type OutputStyleKey,
  type WritingRulesKey,
} from './locales.ts'
import { OutputStyleController, WritingRulesController } from './store.ts'
import {
  OUTPUT_STYLE_SETTINGS_ORDER,
  OUTPUT_STYLE_SETTINGS_SECTION,
  WRITING_RULES_SETTINGS_ORDER,
  WRITING_RULES_SETTINGS_SECTION,
} from '../section.ts'

export type { OutputStyleSectionInjected, OutputStyleSectionProps } from './OutputStyleSection.tsx'
export type { WritingRulesSectionInjected, WritingRulesSectionProps } from './WritingRulesSection.tsx'
export type { OutputStyleKey, WritingRulesKey } from './locales.ts'
export type {
  OutputStyleDraft,
  OutputStyleSlotName,
  OutputStyleSlotState,
  OutputStyleState,
  OutputStyleWire,
  WritingRulesState,
  WritingRulesWire,
} from './store.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Output-style settings page copy. */
    'settings.output-style': OutputStyleKey
    /** Writing-rules settings page copy. */
    'settings.writing-rules': WritingRulesKey
  }
}

/** This package's plugin name. */
export const name = 'ui-personality'

/** Required services; `remote.personality` arrives in the inner scope after this apply's mount. */
export const inject = ['slots', 'locale', 'remote']

/** Locale namespace of the output-style page copy. */
const NS_OUTPUT = 'settings.output-style'

/** Locale namespace of the writing-rules page copy. */
const NS_RULES = 'settings.writing-rules'

/**
 * Mount the personality Remote namespace, both copy dictionaries, and both settings sections.
 * @param ctx - browser plugin context carrying slots, locale, and the Remote carrier.
 */
export async function apply(ctx: ClientContext): Promise<void> {
  const mounted = ctx.get('remote.personality') === undefined ? await ctx.remote.$mount(personalityRemote) : undefined
  ctx.effect(() => ctx.locale.register(NS_OUTPUT, {
    zh: zhOutputStyle, en: enOutputStyle, ja: jaOutputStyle, es: esOutputStyle,
    fr: frOutputStyle, de: deOutputStyle, ru: ruOutputStyle, pt: ptOutputStyle,
  }), 'ui-personality: output-style copy dictionaries')
  ctx.effect(() => ctx.locale.register(NS_RULES, {
    zh: zhWritingRules, en: enWritingRules, ja: jaWritingRules, es: esWritingRules,
    fr: frWritingRules, de: deWritingRules, ru: ruWritingRules, pt: ptWritingRules,
  }), 'ui-personality: writing-rules copy dictionaries')
  const tOutput = ctx.locale.bind(NS_OUTPUT) as OutputStyleSectionInjected['t']
  const tRules = ctx.locale.bind(NS_RULES) as WritingRulesSectionInjected['t']

  ctx.inject(['slots', 'remote.personality'], (scoped) => {
    const outputController = new OutputStyleController({
      readOutputStyle: (slot, signal) => scoped.remote.personality.readOutputStyle(slot, signal),
      saveOutputStyle: (request, signal) => scoped.remote.personality.saveOutputStyle(request, signal),
    })
    const rulesController = new WritingRulesController({
      readWritingRules: signal => scoped.remote.personality.readWritingRules(signal),
      applyWritingRules: (request, signal) => scoped.remote.personality.applyWritingRules(request, signal),
    })
    scoped.slots.inject('settings.section', () => scoped.slots.register({
      name: 'settings.section',
      id: OUTPUT_STYLE_SETTINGS_SECTION,
      order: OUTPUT_STYLE_SETTINGS_ORDER,
      label: () => tOutput('nav'),
      locale: NS_OUTPUT,
      inject: (): OutputStyleSectionInjected => ({
        actions: {
          load: () => outputController.load(),
          reloadSlot: slot => outputController.loadSlot(slot),
          edit: (slot, field, value) => { outputController.edit(slot, field, value) },
          save: slot => outputController.save(slot),
          discard: (slot) => { outputController.discard(slot) },
        },
        activate: () => { void outputController.load() },
        hooks: { snapshot: outputController.store },
        t: tOutput,
      }),
    }, OutputStyleSection))
    scoped.slots.inject('settings.section', () => scoped.slots.register({
      name: 'settings.section',
      id: WRITING_RULES_SETTINGS_SECTION,
      order: WRITING_RULES_SETTINGS_ORDER,
      label: () => tRules('nav'),
      locale: NS_RULES,
      inject: (): WritingRulesSectionInjected => ({
        actions: {
          load: () => rulesController.load(),
          add: rule => rulesController.add(rule),
          updateRule: (id, fields) => rulesController.updateRule(id, fields),
          remove: id => rulesController.remove(id),
          setEnabled: (id, enabled) => rulesController.setEnabled(id, enabled),
          preview: () => rulesController.preview(),
        },
        activate: () => { void rulesController.load() },
        hooks: { snapshot: rulesController.store },
        t: tRules,
      }),
    }, WritingRulesSection))
  })
  if (mounted !== undefined) {
    ctx.effect(() => async () => { await mounted() }, 'ui-personality: remote mount')
  }
}
