/** Build-static first-party Session format migration catalog. */

export { sessionFormatCatalog } from './generated.ts'
export { HISTORICAL_SESSION_EVENT_TYPES, RETIRED_SESSION_EVENT_TYPES } from './vocabulary.ts'
export { createSessionFormatCatalogWithChildren } from './children.ts'
export { historicalSessionFormatCatalog } from './historical.ts'
export { SessionFormatUnsupportedMigrationError } from '@deepseek-ai/dsh-session-format'
