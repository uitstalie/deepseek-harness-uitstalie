/** Pure patch parsing and text application, independent of filesystem providers. */

export { parsePatch, PatchParseError } from './parse.ts'
export { applyHunks } from './apply.ts'
export type { ApplyHunksResult, HunkApplyFailure, MatchNormalization, PatchHunk, PatchOperation } from './types.ts'
