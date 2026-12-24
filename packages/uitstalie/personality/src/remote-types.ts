/**
 * Browser-facing payloads of the personality Remote namespace (`remote.personality`).
 *
 * The settings pages read and save the two output-style slots and the
 * writing-rules document only through these types; the Host owns file
 * locations, validation, limits, and the version guard.
 * @module @deepseek-ai/dsh-personality/types
 */

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The requested output-style slot is not one of the two known slots. */
    'personality/invalid-slot': { readonly slot: string }
    /** The settings file exists but cannot be parsed; the page must not overwrite it. */
    'personality/file-invalid': { readonly file: string }
    /** The submitted output-style fields violate the output-style schema. */
    'personality/invalid-output-style': { readonly slot: string }
    /** The submitted writing-rule mutation violates the rule schema or limits. */
    'personality/invalid-writing-rules': { readonly action: string }
    /** The file changed after the page read it. */
    'personality/stale-version': { readonly file: string }
    /** The persona-card provider is not mounted in this composition. */
    'personality/persona-card-unavailable': { readonly reason: string }
    /** A persona card request, proposal, or guarded file operation failed. */
    'personality/persona-card-error': { readonly code: string; readonly reason: string }
  }
}

export type {
  PersonaCardApprovalRecord,
  PersonaCardDeleteRequest,
  PersonaCardImportRequest,
  PersonaCardInstallReceipt,
  PersonaCardInvalidView,
  PersonaCardListingView,
  PersonaCardProposalKind,
  PersonaCardProposalState,
  PersonaCardProposalView,
  PersonaCardReloadView,
  PersonaCardSummaryView,
} from '@deepseek-ai/dsh-persona-card/types'

/** One output-style slot name accepted on the wire. */
export type PersonalityOutputStyleSlot = 'ordinary' | 'super'

/** One writing-rules action accepted on the wire. */
export type PersonalityWritingRuleAction = 'add' | 'update' | 'remove' | 'enable' | 'disable' | 'preview'

/** Allowed values for every output-style enum. */
export interface PersonalityOutputStyleChoices {
  /** Accepted tone values. */
  readonly tone: readonly string[]
  /** Accepted length values. */
  readonly length: readonly string[]
  /** Accepted list-style values. */
  readonly lists: readonly string[]
  /** Accepted dispatch-voice values. */
  readonly dispatchVoice: readonly string[]
}

/** One validated output-style configuration as the page edits it. */
export interface PersonalityOutputStyleFields {
  /** Overall tone. */
  readonly tone: string
  /** Reply length. */
  readonly length: string
  /** Whether to lead with the conclusion. */
  readonly leadWithConclusion: boolean
  /** When lists are allowed. */
  readonly lists: string
  /** Voice used for super-agent dispatch reports. */
  readonly dispatchVoice: string
}

/** One output-style slot read by the settings page. */
export interface PersonalityOutputStyleView {
  /** Slot the view describes. */
  readonly slot: PersonalityOutputStyleSlot
  /** Absolute path shown to the user. */
  readonly path: string
  /** Present when parsed, missing when the file is absent, invalid when it cannot be parsed. */
  readonly status: 'present' | 'missing' | 'invalid'
  /** Validated fields; present for a present or missing slot. */
  readonly config?: PersonalityOutputStyleFields
  /** Opaque store version for a guarded save. */
  readonly version?: string
  /** Parse failure detail when status is invalid. */
  readonly error?: string
  /** Allowed enum values so the page renders options without copying the schema. */
  readonly choices: PersonalityOutputStyleChoices
}

/** One output-style save request. */
export interface PersonalityOutputStyleSaveRequest {
  /** Slot to write. */
  readonly slot: string
  /** Fields to validate and serialize. */
  readonly fields: PersonalityOutputStyleFields
  /** Version read before editing; omitted when the file was absent. */
  readonly expectedVersion?: string
}

/** One stored writing rule as the page edits it. */
export interface PersonalityWritingRuleView {
  /** Lower-kebab rule id. */
  readonly id: string
  /** Rule text. */
  readonly text: string
  /** Whether the rule is enabled. */
  readonly enabled: boolean
  /** Sort key. */
  readonly order: number
}

/** One writing-rules mutation requested by the page. */
export interface PersonalityWritingRuleInput {
  /** Action to apply. */
  readonly action: string
  /** Rule id; required except for add. */
  readonly id?: string
  /** Rule text; required for add and update. */
  readonly text?: string
  /** Sort key. */
  readonly order?: number
  /** Enabled state. */
  readonly enabled?: boolean
}

/** Limits reported by the Host so the page never copies them. */
export interface PersonalityWritingRulesLimits {
  /** Maximum number of stored rules. */
  readonly maxRules: number
  /** Maximum characters in one rule text. */
  readonly maxTextChars: number
  /** Maximum enabled rule-text bytes. */
  readonly maxEnabledTextBytes: number
}

/** The writing-rules document plus its prompt classification. */
export interface PersonalityWritingRulesView {
  /** Absolute path shown to the user. */
  readonly path: string
  /** `ok` when parsed (or absent), `invalid` when the file cannot be parsed. */
  readonly status: 'ok' | 'invalid'
  /** All stored rules in file order. */
  readonly rules: readonly PersonalityWritingRuleView[]
  /** Opaque store version for a guarded mutation. */
  readonly version?: string
  /** Parse failure detail when status is invalid. */
  readonly error?: string
  /** Enabled rules resident in the system prompt. */
  readonly resident: readonly PersonalityWritingRuleView[]
  /** Enabled rules beyond the resident core. */
  readonly onDemand: readonly PersonalityWritingRuleView[]
  /** Number of enabled rules kept resident. */
  readonly residentLimit: number
  /** Server-rendered prompt preview text. */
  readonly preview: string
  /** Server-owned rule limits. */
  readonly limits: PersonalityWritingRulesLimits
}

/** One writing-rules mutation request. */
export interface PersonalityWritingRulesRequest {
  /** Mutation fields. */
  readonly input: PersonalityWritingRuleInput
  /** Version read before mutating; omitted when the file was absent. */
  readonly expectedVersion?: string
}
