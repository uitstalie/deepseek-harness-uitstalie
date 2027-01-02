/**
 * The personality settings Remote namespace (`remote.personality`).
 *
 * The browser settings pages read and write the two output-style slots and
 * `WRITING_RULES.yaml` through this controlled Host API. Every path comes
 * from the personality module, validation and limits stay in the owning
 * modules, and every write carries the version observed by the page so a
 * concurrent edit is reported as a stale conflict instead of overwritten.
 * @module @deepseek-ai/dsh-personality/remote
 */

import type { Context } from '@deepseek-ai/cordis'
import { FsError } from '@deepseek-ai/dsh-fs'
import { readDocument } from '@deepseek-ai/dsh-refresh-core'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import {
  DEFAULT_OUTPUT_STYLE,
  OUTPUT_STYLE_STORE_PATH,
  SUPERAGENT_OUTPUT_STYLE_STORE_PATH,
} from './defaults.ts'
import {
  OUTPUT_LENGTHS,
  OUTPUT_LIST_STYLES,
  OUTPUT_TONES,
  OUTPUT_DISPATCH_VOICES,
  OUTPUT_STYLE_SLOTS,
  outputStylePath,
  parseOutputStyle,
  validateOutputStyle,
  writeOutputStyle,
} from './output-style.ts'
import type { OutputStyleSlot } from './output-style.ts'
import {
  WRITING_RULES_MAX_RULES,
  WRITING_RULES_MAX_TEXT_BYTES,
  WRITING_RULES_MAX_TEXT_CHARS,
  WRITING_RULES_RESIDENT_MAX,
  mutateWritingRules,
  parseWritingRules,
  previewWritingRules,
  readWritingRules,
  splitWritingRules,
  writeWritingRules,
  writingRulesPath,
} from './writing-rules.ts'
import type { WritingRuleInput } from './writing-rules.ts'
import type {
  PersonalityOutputStyleChoices,
  PersonalityOutputStyleSaveRequest,
  PersonalityOutputStyleView,
  PersonalityWritingRuleInput,
  PersonalityWritingRulesRequest,
  PersonalityWritingRulesView,
} from './remote-types.ts'
import type {
  PersonaCardAdmin,
} from '@deepseek-ai/dsh-persona-card'
import type {
  PersonaCardDeleteRequest,
  PersonaCardImportRequest,
  PersonaCardListingView,
  PersonaCardProposalView,
  PersonaCardReloadView,
} from '@deepseek-ai/dsh-persona-card/types'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The wire-facing settings projection of the personality provider. */
    personalityRemote: PersonalityRemote
  }
}

/** The enum choices the settings page renders. */
const CHOICES: PersonalityOutputStyleChoices = Object.freeze({
  tone: [...OUTPUT_TONES],
  length: [...OUTPUT_LENGTHS],
  lists: [...OUTPUT_LIST_STYLES],
  dispatchVoice: [...OUTPUT_DISPATCH_VOICES],
})

/** The writing-rules limits reported to the page. */
const RULE_LIMITS = Object.freeze({
  maxRules: WRITING_RULES_MAX_RULES,
  maxTextChars: WRITING_RULES_MAX_TEXT_CHARS,
  maxEnabledTextBytes: WRITING_RULES_MAX_TEXT_BYTES,
})

/** Validate one wire slot name. */
function assertSlot(slot: string): OutputStyleSlot {
  if (!(OUTPUT_STYLE_SLOTS as readonly string[]).includes(slot)) {
    throw new RemoteError('personality/invalid-slot', `unknown output-style slot ${JSON.stringify(slot)}`, { slot })
  }
  return slot as OutputStyleSlot
}

/** Whether one store write failed because the file moved or was created concurrently. */
function isStaleConflict(error: unknown): boolean {
  return error instanceof FsError
    && (error.code === 'FS_STALE_VERSION' || error.code === 'FS_NOT_OBSERVED' || error.code === 'FS_ALREADY_EXISTS')
}

/** One line message from an unknown failure. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Store path of one output-style slot. */
function outputStyleStorePath(slot: OutputStyleSlot): string {
  return slot === 'super' ? SUPERAGENT_OUTPUT_STYLE_STORE_PATH : OUTPUT_STYLE_STORE_PATH
}

/** Build the view of one output-style slot from the store. */
async function outputStyleView(ctx: Context, slot: OutputStyleSlot, signal: AbortSignal): Promise<PersonalityOutputStyleView> {
  const raw = await readDocument(ctx, undefined, outputStyleStorePath(slot), { scope: 'global', signal })
  const path = outputStylePath(slot, ctx.systemEnvironment)
  if (raw.text === undefined) {
    return {
      slot,
      path,
      status: 'missing',
      config: { ...DEFAULT_OUTPUT_STYLE },
      choices: CHOICES,
    }
  }
  try {
    return {
      slot,
      path,
      status: 'present',
      config: parseOutputStyle(raw.text),
      ...raw.version === undefined ? {} : { version: raw.version },
      choices: CHOICES,
    }
  } catch (error: unknown) {
    return { slot, path, status: 'invalid', error: messageOf(error), choices: CHOICES }
  }
}

/** Build the writing-rules view from a parsed document. */
function writingRulesView(
  document: ReturnType<typeof parseWritingRules>,
  version: string | undefined,
  environment: Context['systemEnvironment'],
): PersonalityWritingRulesView {
  const layers = splitWritingRules(document)
  return {
    path: writingRulesPath(environment),
    status: 'ok',
    rules: document.rules,
    ...version === undefined ? {} : { version },
    resident: layers.resident,
    onDemand: layers.onDemand,
    residentLimit: WRITING_RULES_RESIDENT_MAX,
    preview: previewWritingRules(document),
    limits: RULE_LIMITS,
  }
}

/** Validate the wire mutation fields before handing them to the rule module. */
function writingRuleInputOf(input: PersonalityWritingRuleInput): WritingRuleInput {
  const action = input.action
  if (action !== 'add' && action !== 'update' && action !== 'remove'
    && action !== 'enable' && action !== 'disable' && action !== 'preview') {
    throw new RemoteError('personality/invalid-writing-rules', `unknown writing-rule action ${JSON.stringify(action)}`, { action })
  }
  if (input.id !== undefined && typeof input.id !== 'string') {
    throw new RemoteError('personality/invalid-writing-rules', 'writing rule id must be a string', { action })
  }
  if (input.text !== undefined && typeof input.text !== 'string') {
    throw new RemoteError('personality/invalid-writing-rules', 'writing rule text must be a string', { action })
  }
  if (input.order !== undefined && typeof input.order !== 'number') {
    throw new RemoteError('personality/invalid-writing-rules', 'writing rule order must be a number', { action })
  }
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
    throw new RemoteError('personality/invalid-writing-rules', 'writing rule enabled must be a boolean', { action })
  }
  return {
    action,
    ...input.id === undefined ? {} : { id: input.id },
    ...input.text === undefined ? {} : { text: input.text },
    ...input.order === undefined ? {} : { order: input.order },
    ...input.enabled === undefined ? {} : { enabled: input.enabled },
  }
}

/**
 * The `remote.personality` namespace.
 *
 * The methods accept only slot names and action payloads, never paths; every
 * write is version-fenced and stale writes fail without touching the file.
 */
export default class PersonalityRemote extends TypertRemoteService {
  static inject = ['fs', 'systemEnvironment']

  /**
   * @param ctx - owning context carrying the filesystem and environment services.
   */
  constructor(ctx: Context) {
    // The Remote has its own service key and uses the personality namespace on the wire.
    super(ctx, 'personalityRemote', { namespace: 'personality' })
  }

  /**
   * Read one output-style slot.
   * @param slot - `ordinary` or `super`.
   * @param signal - gateway-supplied cancellation.
   * @returns the current fields, status, version, and allowed enum values.
   */
  @Remote
  async readOutputStyle(slot: string, signal: AbortSignal): Promise<PersonalityOutputStyleView> {
    return await outputStyleView(this.ctx, assertSlot(slot), signal)
  }

  /**
   * Validate and save one output-style slot.
   * @param request - slot, fields, and the version observed before editing.
   * @param signal - gateway-supplied cancellation.
   * @returns the view after the write.
   * @throws {RemoteError} invalid slot/fields, an unparseable existing file, or a stale version.
   */
  @Remote
  async saveOutputStyle(request: PersonalityOutputStyleSaveRequest, signal: AbortSignal): Promise<PersonalityOutputStyleView> {
    const slot = assertSlot(request.slot)
    const raw = await readDocument(this.ctx, undefined, outputStyleStorePath(slot), { scope: 'global', signal })
    if (raw.text !== undefined) {
      try {
        parseOutputStyle(raw.text)
      } catch (error: unknown) {
        throw new RemoteError(
          'personality/file-invalid',
          `${outputStylePath(slot, this.ctx.systemEnvironment)} exists but cannot be parsed: ${messageOf(error)}`,
          { file: outputStylePath(slot, this.ctx.systemEnvironment) },
          { cause: error },
        )
      }
    }
    if (request.expectedVersion !== raw.version) {
      throw new RemoteError(
        'personality/stale-version',
        `${outputStylePath(slot, this.ctx.systemEnvironment)} changed after it was read; reload before saving`,
        { file: outputStylePath(slot, this.ctx.systemEnvironment) },
      )
    }
    let config
    try {
      config = validateOutputStyle({ version: 1, ...request.fields })
    } catch (error: unknown) {
      throw new RemoteError(
        'personality/invalid-output-style',
        messageOf(error),
        { slot },
        { cause: error },
      )
    }
    try {
      await writeOutputStyle(this.ctx, slot, config, raw.version, signal)
    } catch (error: unknown) {
      if (isStaleConflict(error)) {
        throw new RemoteError(
          'personality/stale-version',
          `${outputStylePath(slot, this.ctx.systemEnvironment)} changed while saving; reload before saving`,
          { file: outputStylePath(slot, this.ctx.systemEnvironment) },
          { cause: error },
        )
      }
      throw error
    }
    return await outputStyleView(this.ctx, slot, signal)
  }

  /**
   * Read `WRITING_RULES.yaml` and its prompt classification.
   * @param signal - gateway-supplied cancellation.
   * @returns the stored rules, resident/on-demand split, preview, and limits.
   */
  @Remote
  async readWritingRules(signal: AbortSignal): Promise<PersonalityWritingRulesView> {
    try {
      const read = await readWritingRules(this.ctx, signal)
      return writingRulesView(read.document, read.version, this.ctx.systemEnvironment)
    } catch (error: unknown) {
      return {
        path: writingRulesPath(this.ctx.systemEnvironment),
        status: 'invalid',
        rules: [],
        error: messageOf(error),
        resident: [],
        onDemand: [],
        residentLimit: WRITING_RULES_RESIDENT_MAX,
        preview: '',
        limits: RULE_LIMITS,
      }
    }
  }

  /**
   * Apply one writing-rule mutation through the version guard.
   * @param request - action fields and the version observed before mutating.
   * @param signal - gateway-supplied cancellation.
   * @returns the view after the mutation, or the current view for `preview`.
   * @throws {RemoteError} invalid action/fields, an unparseable file, or a stale version.
   */
  @Remote
  async applyWritingRules(request: PersonalityWritingRulesRequest, signal: AbortSignal): Promise<PersonalityWritingRulesView> {
    const input = writingRuleInputOf(request.input)
    let current: Awaited<ReturnType<typeof readWritingRules>>
    try {
      current = await readWritingRules(this.ctx, signal)
    } catch (error: unknown) {
      throw new RemoteError(
        'personality/file-invalid',
        `${writingRulesPath(this.ctx.systemEnvironment)} exists but cannot be parsed: ${messageOf(error)}`,
        { file: writingRulesPath(this.ctx.systemEnvironment) },
        { cause: error },
      )
    }
    if (request.expectedVersion !== current.version) {
      throw new RemoteError(
        'personality/stale-version',
        `${writingRulesPath(this.ctx.systemEnvironment)} changed after it was read; reload before saving`,
        { file: writingRulesPath(this.ctx.systemEnvironment) },
      )
    }
    let next: ReturnType<typeof mutateWritingRules>
    try {
      next = mutateWritingRules(current.document, input)
    } catch (error: unknown) {
      throw new RemoteError(
        'personality/invalid-writing-rules',
        messageOf(error),
        { action: input.action },
        { cause: error },
      )
    }
    if (input.action === 'preview') {
      return writingRulesView(next.document, current.version, this.ctx.systemEnvironment)
    }
    try {
      const written = await writeWritingRules(this.ctx, next.document, current.version, signal)
      return writingRulesView(next.document, written.version, this.ctx.systemEnvironment)
    } catch (error: unknown) {
      if (isStaleConflict(error)) {
        throw new RemoteError(
          'personality/stale-version',
          `${writingRulesPath(this.ctx.systemEnvironment)} changed while saving; reload before saving`,
          { file: writingRulesPath(this.ctx.systemEnvironment) },
          { cause: error },
        )
      }
      throw error
    }
  }

  /**
   * List persona cards with load validity and provider availability.
   * @param signal - gateway-supplied cancellation.
   * @returns the guarded listing of valid, invalid, and symlinked card entries.
   */
  @Remote
  async listPersonaCards(signal: AbortSignal): Promise<PersonaCardListingView> {
    return await this.personaCardCall(signal, admin => admin.listCards())
  }

  /**
   * List persona card import/delete proposals, newest first.
   * @param signal - gateway-supplied cancellation.
   * @returns proposal views with bounded summaries and approval/receipt records.
   */
  @Remote
  async listPersonaCardProposals(signal: AbortSignal): Promise<PersonaCardProposalView[]> {
    return await this.personaCardCall(signal, admin => [...admin.listProposals()])
  }

  /**
   * Validate and preview a Character Card V2/V3 import. Writes nothing.
   * @param request - raw JSON text, optional card id, and replace flag.
   * @param signal - gateway-supplied cancellation.
   * @returns the pending proposal view with warnings, quarantine names, summary, and digest.
   */
  @Remote
  async previewPersonaCardImport(request: PersonaCardImportRequest, signal: AbortSignal): Promise<PersonaCardProposalView> {
    return await this.personaCardCall(signal, admin => admin.previewImport(request))
  }

  /**
   * Preview deleting one observed card. Writes nothing.
   * @param request - the existing card id.
   * @param signal - gateway-supplied cancellation.
   * @returns the pending delete proposal.
   */
  @Remote
  async previewPersonaCardDelete(request: PersonaCardDeleteRequest, signal: AbortSignal): Promise<PersonaCardProposalView> {
    return await this.personaCardCall(signal, admin => admin.previewDelete(request))
  }

  /**
   * Record the settings-page user approval for one pending proposal.
   * @param proposalId - pending proposal id.
   * @param signal - gateway-supplied cancellation.
   * @returns the approved proposal with its approval record.
   */
  @Remote
  async approvePersonaCardProposal(proposalId: string, signal: AbortSignal): Promise<PersonaCardProposalView> {
    return await this.personaCardCall(signal, admin => admin.approve(proposalId, { channel: 'settings-ui' }))
  }

  /**
   * Record the settings-page user rejection or cancellation of one proposal.
   * @param proposalId - proposal id.
   * @param signal - gateway-supplied cancellation.
   * @returns the decided proposal.
   */
  @Remote
  async rejectPersonaCardProposal(proposalId: string, signal: AbortSignal): Promise<PersonaCardProposalView> {
    return await this.personaCardCall(signal, admin => admin.reject(proposalId, { channel: 'settings-ui', cancel: true }))
  }

  /**
   * Install an already user-approved proposal through the guarded host write and reload.
   * @param proposalId - approved proposal id.
   * @param signal - gateway-supplied cancellation.
   * @returns the final proposal view with the actual file state, reload result, and availability.
   */
  @Remote
  async installPersonaCardProposal(proposalId: string, signal: AbortSignal): Promise<PersonaCardProposalView> {
    return await this.personaCardCall(signal, admin => admin.install(proposalId))
  }

  /**
   * Reload the persona-card provider cache and report actual availability.
   * @param signal - gateway-supplied cancellation.
   * @returns the reload result.
   */
  @Remote
  async reloadPersonaCards(signal: AbortSignal): Promise<PersonaCardReloadView> {
    return await this.personaCardCall(signal, admin => admin.reload())
  }

  /** Resolve the mounted persona-card admin service or report that the provider is absent. */
  private personaCardAdmin(): PersonaCardAdmin {
    const admin = this.ctx.get('personaCardAdmin')
    if (admin === undefined) {
      const reason = 'persona-card provider is not mounted; persona card management is unavailable'
      throw new RemoteError('personality/persona-card-unavailable', reason, { reason })
    }
    return admin
  }

  /** Run one persona-card admin call and map host failures to a typed RemoteError. */
  private async personaCardCall<T>(signal: AbortSignal, run: (admin: PersonaCardAdmin) => Promise<T> | T): Promise<T> {
    signal.throwIfAborted()
    try {
      return await run(this.personaCardAdmin())
    } catch (error: unknown) {
      if (error instanceof RemoteError) throw error
      const reason = messageOf(error)
      const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'PERSONA_CARD_ERROR'
      throw new RemoteError('personality/persona-card-error', reason, { code, reason }, { cause: error })
    }
  }
}
