/**
 * Public surface of the persona card package.
 * @module @deepseek-ai/dsh-persona
 */

import type { Context } from '@deepseek-ai/cordis'
import { apply as applyProvider } from './provider.ts'
import type { Config } from './provider.ts'

export { PERSONA_SCHEMA, DEFAULT_PERSONA_MAX_BYTES } from './constants.ts'
export type {
  ParsePersonaOptions,
  PersonaCard,
  PersonaError,
  PersonaErrorCode,
  PersonaImport,
  PersonaMetadata,
  PersonaResult,
  PersonaStateSchema,
  RenderPersonaOptions,
} from './types.ts'
export { parsePersonaCard, renderPersonaText } from './card.ts'
export { parsePersonaFile, serializePersonaFile, PersonaSerializationError } from './serialize.ts'
export { importCharacterCard } from './import.ts'
export {
  PersonaCardFileError,
  PersonaCardFileStore,
  assertSafePersonaCardId,
  createPersonaCardFileStore,
  deletePersonaCardFile,
  digestOfText,
  listPersonaCardFiles,
  personaCardIdFromName,
  readPersonaCardFile,
  savePersonaCardFile,
} from './files.ts'
export type {
  PersonaCardDeleteGuard,
  PersonaCardFileEntry,
  PersonaCardFileErrorCode,
  PersonaCardFileStoreOptions,
  PersonaCardInvalidEntry,
  PersonaCardListing,
  PersonaCardSaveOptions,
  PersonaCardSaveResult,
} from './files.ts'
export {
  PERSONA_CARD_PROPOSAL_TTL_MS,
  PERSONA_CARD_USER_ID,
  PersonaCardAdmin,
  PersonaCardAdminError,
} from './admin.ts'
export type {
  PersonaCardAdminErrorCode,
  PersonaCardAdminOptions,
  PersonaCardApprovalRecord,
  PersonaCardDeleteRequest,
  PersonaCardImportRequest,
  PersonaCardInstallReceipt,
  PersonaCardInvalidView,
  PersonaCardListingView,
  PersonaCardProposalKind,
  PersonaCardProposalState,
  PersonaCardProposalView,
  PersonaCardReloadReport,
  PersonaCardReloadView,
  PersonaCardSummaryView,
} from './admin.ts'
export { personaCardsTool } from './tool.ts'
export type { PersonaCardsAction } from './tool.ts'

export { PERSONA_CARDS_DIRECTORY, PERSONA_CARD_SECTION_NAME, PERSONA_CARD_SECTION_ORDER, Config, loadPersonaCards, name } from './provider.ts'
export type { PersonaCards } from './provider.ts'

export {
  DIRECTOR_COMMAND_NAME,
  DIRECTOR_COMMAND_USAGE,
  directorCommand,
  PERSONA_COMMAND_NAME,
  PERSONA_COMMAND_USAGE,
  personaCommand,
  registerDirectorCommand,
  registerPersonaCommands,
} from './commands.ts'
export type { DirectorCommandTarget, PersonaCommandTarget } from './commands.ts'

export {
  DIRECTOR_NOTE_CLEARED,
  DIRECTOR_NOTE_MAX_BYTES,
  DIRECTOR_NOTE_SECTION_NAME,
  DIRECTOR_NOTE_TITLE,
  directorNoteMessage,
  isDirectorNoteSource,
  normalizeDirectorNote,
  renderDirectorNote,
  syncDirectorNote,
} from './director.ts'
export type { DirectorNoteSource } from './director.ts'

export {
  PERSONA_STATE_HISTORY_LIMIT,
  PERSONA_STATE_MAX_BYTES,
  PERSONA_STATE_SECTION_NAME,
  PERSONA_STATE_TITLE,
  PersonaStateStore,
  isPersonaStateSource,
  personaStateMessage,
  personaStateTool,
  renderPersonaStateText,
  syncPersonaStateMessage,
  validatePersonaStateValue,
} from './state.ts'
export type {
  PersonaStateMutation,
  PersonaStateRecord,
  PersonaStateRevision,
  PersonaStateSource,
  PersonaStateTarget,
  PersonaStateValues,
} from './state.ts'

/** The capability organizer that gates this row; the filesystem seam guards card writes. */
export const inject = ['dafeiyu', 'fs']

/**
 * Reload the mounted persona-card provider cache through the host service.
 * @param ctx - context with the mounted persona-card provider.
 * @returns the actual reload result and card ids loaded.
 * @throws Error when the persona-card provider is not mounted.
 */
export async function reloadPersonaCards(ctx: Context): Promise<import('./admin.ts').PersonaCardReloadView> {
  const admin = ctx.get('personaCardAdmin')
  if (admin === undefined) throw /* plain-error: legacy */ new Error('persona-card provider is not mounted; reloadPersonaCards needs ctx.personaCardAdmin')
  return await admin.reload()
}

/**
 * Mount the persona-card capability provider on a Loader row.
 * @param ctx - plugin context.
 * @param config - the row configuration (`active`, `maxBytes`).
 */
export function apply(ctx: Context, config: Config): void {
  applyProvider(ctx, config)
}
