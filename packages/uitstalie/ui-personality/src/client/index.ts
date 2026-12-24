/**
 * The personality plugin page's browser plugin: mounts the personality Remote
 * namespace, registers the output-style, writing-rules, and persona-card copy
 * dictionaries, and contributes one `plugins.bundle.config` page keyed by the
 * self-developed personality bundle package name instead of Settings sections.
 *
 * The Remote entry is mounted rather than declared in `inject`: the namespace
 * exists only after this apply's own `$mount`, so a module-level requirement
 * would wait forever on a service only this plugin can provide. A runtime that
 * already provides the namespace is left alone instead of mounting a second
 * copy.
 * @module @deepseek-ai/dsh-client-ui-personality/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the shell's SlotMap merge and configForms service type.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the `plugins.bundle.config` slot declaration into this program.
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the ctx.remote merge and the ClientRemote method types.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import personalityRemote from '@deepseek-ai/dsh-personality/remote'
import { PersonalityBundlePage } from './PersonalityBundlePage.tsx'
import type { PersonalityBundlePageInjected } from './PersonalityBundlePage.tsx'
import type { OutputStyleSectionInjected } from './OutputStyleSection.tsx'
import type { WritingRulesSectionInjected } from './WritingRulesSection.tsx'
import type { PersonaCardSectionInjected } from './PersonaCardSection.tsx'
import type { PersonaImportSectionInjected } from './PersonaImportSection.tsx'
import { PersonaImportController } from './persona-import.ts'
import {
  deOutputStyle,
  dePersonaCard,
  deWritingRules,
  enOutputStyle,
  enPersonaCard,
  enPersonaImport,
  enWritingRules,
  esOutputStyle,
  esPersonaCard,
  esWritingRules,
  frOutputStyle,
  frPersonaCard,
  frWritingRules,
  jaOutputStyle,
  jaPersonaCard,
  jaWritingRules,
  ptOutputStyle,
  ptPersonaCard,
  ptWritingRules,
  ruOutputStyle,
  ruPersonaCard,
  ruWritingRules,
  zhOutputStyle,
  zhPersonaCard,
  zhPersonaImport,
  zhWritingRules,
  type OutputStyleKey,
  type PersonaCardKey,
  type PersonaImportKey,
  type WritingRulesKey,
} from './locales.ts'
import { OutputStyleController, WritingRulesController } from './store.ts'
import { PersonaCardSettingsController, type PersonaCardRowConfig } from './settings.ts'
import { PERSONALITY_BUNDLE_PACKAGE } from '../section.ts'

export type { PersonalityBundlePageInjected, PersonalityBundlePageProps } from './PersonalityBundlePage.tsx'
export type { OutputStyleSectionInjected, OutputStyleSectionProps } from './OutputStyleSection.tsx'
export type { WritingRulesSectionInjected, WritingRulesSectionProps } from './WritingRulesSection.tsx'
export type { PersonaCardSectionInjected, PersonaCardSectionProps } from './PersonaCardSection.tsx'
export type { PersonaImportSectionInjected, PersonaImportSectionProps } from './PersonaImportSection.tsx'
export type { OutputStyleKey, PersonaCardKey, PersonaImportKey, WritingRulesKey } from './locales.ts'
export type { PersonaCardRowConfig, PersonaCardSettingsField, PersonaCardSettingsState } from './settings.ts'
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
    /** Persona-card configuration block copy. */
    'settings.persona-card': PersonaCardKey
    /** Persona-card import/delete block copy. */
    'settings.persona-import': PersonaImportKey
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

/** Locale namespace of the persona-card block copy. */
const NS_PERSONA = 'settings.persona-card'
/** Locale namespace of the persona-card import/delete block copy. */
const NS_PERSONA_IMPORT = 'settings.persona-import'

/**
 * Mount the personality Remote namespace, the three copy dictionaries, and the bundle configuration page.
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
  ctx.effect(() => ctx.locale.register(NS_PERSONA, {
    zh: zhPersonaCard, en: enPersonaCard, ja: jaPersonaCard, es: esPersonaCard,
    fr: frPersonaCard, de: dePersonaCard, ru: ruPersonaCard, pt: ptPersonaCard,
  }), 'ui-personality: persona-card copy dictionaries')
  ctx.effect(() => ctx.locale.register(NS_PERSONA_IMPORT, {
    zh: zhPersonaImport, en: enPersonaImport, ja: enPersonaImport, es: enPersonaImport,
    fr: enPersonaImport, de: enPersonaImport, ru: enPersonaImport, pt: enPersonaImport,
  }), 'ui-personality: persona-card import copy dictionaries')
  const tOutput = ctx.locale.bind(NS_OUTPUT) as OutputStyleSectionInjected['t']
  const tRules = ctx.locale.bind(NS_RULES) as WritingRulesSectionInjected['t']
  const tPersona = ctx.locale.bind(NS_PERSONA) as PersonaCardSectionInjected['t']
  const tPersonaImport = ctx.locale.bind(NS_PERSONA_IMPORT) as PersonaImportSectionInjected['t']

  ctx.inject(['slots', 'remote.personality'], (scoped) => {
    const outputController = new OutputStyleController({
      readOutputStyle: (slot, signal) => scoped.remote.personality.readOutputStyle(slot, signal),
      saveOutputStyle: (request, signal) => scoped.remote.personality.saveOutputStyle(request, signal),
    })
    const rulesController = new WritingRulesController({
      readWritingRules: signal => scoped.remote.personality.readWritingRules(signal),
      applyWritingRules: (request, signal) => scoped.remote.personality.applyWritingRules(request, signal),
    })
    const personaController = new PersonaCardSettingsController(
      scoped.get('configForms')?.get<PersonaCardRowConfig>('persona-card'),
    )
    const personaImportController = new PersonaImportController({
      listPersonaCards: signal => scoped.remote.personality.listPersonaCards(signal),
      listPersonaCardProposals: signal => scoped.remote.personality.listPersonaCardProposals(signal),
      previewPersonaCardImport: (request, signal) => scoped.remote.personality.previewPersonaCardImport(request, signal),
      previewPersonaCardDelete: (request, signal) => scoped.remote.personality.previewPersonaCardDelete(request, signal),
      approvePersonaCardProposal: (proposalId, signal) => scoped.remote.personality.approvePersonaCardProposal(proposalId, signal),
      rejectPersonaCardProposal: (proposalId, signal) => scoped.remote.personality.rejectPersonaCardProposal(proposalId, signal),
      installPersonaCardProposal: (proposalId, signal) => scoped.remote.personality.installPersonaCardProposal(proposalId, signal),
      reloadPersonaCards: signal => scoped.remote.personality.reloadPersonaCards(signal),
    })
    scoped.effect(() => () => { personaController.dispose() }, 'ui-personality: persona-card settings controller')
    scoped.slots.inject('plugins.bundle.config', () => scoped.slots.register({
      name: 'plugins.bundle.config',
      key: PERSONALITY_BUNDLE_PACKAGE,
      locale: NS_OUTPUT,
      inject: (): PersonalityBundlePageInjected => ({
        actions: {
          outputStyle: {
            load: () => outputController.load(),
            reloadSlot: slot => outputController.loadSlot(slot),
            edit: (slot, field, value) => { outputController.edit(slot, field, value) },
            save: slot => outputController.save(slot),
            discard: (slot) => { outputController.discard(slot) },
          },
          writingRules: {
            load: () => rulesController.load(),
            add: rule => rulesController.add(rule),
            updateRule: (id, fields) => rulesController.updateRule(id, fields),
            remove: id => rulesController.remove(id),
            setEnabled: (id, enabled) => rulesController.setEnabled(id, enabled),
            preview: () => rulesController.preview(),
          },
          personaCard: {
            edit: (field, value) => { personaController.edit(field, value) },
            save: () => personaController.save(),
            discard: () => { personaController.discard() },
          },
          personaImport: {
            load: () => personaImportController.load(),
            setDraft: (text) => { personaImportController.setDraft(text) },
            setCardId: (cardId) => { personaImportController.setCardId(cardId) },
            setReplaceExisting: (replace) => { personaImportController.setReplaceExisting(replace) },
            previewImport: () => personaImportController.previewImport(),
            previewDelete: cardId => personaImportController.previewDelete(cardId),
            selectProposal: (proposal) => { personaImportController.selectProposal(proposal) },
            confirmProposal: () => personaImportController.confirmProposal(),
            cancelProposal: () => personaImportController.cancelProposal(),
            dismissProposal: () => { personaImportController.dismissProposal() },
            reload: () => personaImportController.reload(),
          },
        },
        activateOutputStyle: () => { void outputController.load() },
        activateWritingRules: () => { void rulesController.load() },
        discardOnLeave: () => {
          outputController.discard('ordinary')
          outputController.discard('super')
          personaController.discard()
        },
        hooks: {
          outputStyle: outputController.store,
          writingRules: rulesController.store,
          personaCard: personaController.store,
          personaImport: personaImportController.store,
        },
        tOutputStyle: tOutput,
        tWritingRules: tRules,
        tPersonaCard: tPersona,
        tPersonaImport,
      }),
    }, PersonalityBundlePage))
  })
  if (mounted !== undefined) {
    ctx.effect(() => async () => { await mounted() }, 'ui-personality: remote mount')
  }
}
