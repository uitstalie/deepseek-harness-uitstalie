/**
 * Display resolution: a preset that declares dictionary keys resolves through
 * the active locale, user-authored metadata is never translated, and the
 * registry publishes the declared copy on the roster rows it returns.
 */

import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { isBuiltInPreset, presetDisplayText } from '../src/display.ts'
import type { BuiltInPresetCopyKey } from '../src/types.ts'
import { declare, harness } from './harness.ts'

const t = (key: BuiltInPresetCopyKey): string => `t:${key}`

/** A declaration carrying the standard preset's copy keys. */
const STANDARD_COPY = { name: 'presetStandardName', description: 'presetStandardDescription' } as const

const contexts: Context[] = []
afterEach(async () => { for (const ctx of contexts.splice(0)) await ctx.fiber.dispose() })
async function setup() { const ctx = await harness(); contexts.push(ctx); return ctx }

describe('isBuiltInPreset', () => {
  it('is true exactly when the declaration carries copy keys', () => {
    expect(isBuiltInPreset({ id: 'standard', copy: STANDARD_COPY })).toBe(true)
    expect(isBuiltInPreset({ id: 'standard', name: 'Standard' })).toBe(false)
    expect(isBuiltInPreset({ id: 'mine', name: '我的模式', description: '自述' })).toBe(false)
    expect(isBuiltInPreset({ id: 'unknown' })).toBe(false)
  })
})

describe('presetDisplayText', () => {
  it('resolves a preset through the keys its declaration names', () => {
    expect(presetDisplayText({ id: 'reviewer', copy: { name: 'presetReviewerName', description: 'presetReviewerDescription' } }, t))
      .toEqual({ name: 't:presetReviewerName', description: 't:presetReviewerDescription' })
  })

  it('prefers the declared copy over the metadata a shipped preset also publishes', () => {
    // Every shipped preset keeps its YAML name and description for non-UI readers.
    expect(presetDisplayText({ id: 'subagent-slim', name: 'Subagent slim', description: 'Spawned worker face.', copy: { name: 'presetSubagentSlimName', description: 'presetSubagentSlimDescription' } }, t))
      .toEqual({ name: 't:presetSubagentSlimName', description: 't:presetSubagentSlimDescription' })
  })

  it('keeps a preset that declares no copy on its own metadata', () => {
    expect(presetDisplayText({ id: 'mine', name: '我的模式', description: '自述' }, t))
      .toEqual({ name: '我的模式', description: '自述' })
    expect(presetDisplayText({ id: 'standard', name: 'Team standard' }, t))
      .toEqual({ name: 'Team standard' })
  })

  it('falls back to the id for a preset publishing no metadata', () => {
    expect(presetDisplayText({ id: 'future' }, t)).toEqual({ name: 'future' })
    expect(presetDisplayText({ id: 'bare' }, t)).toEqual({ name: 'bare' })
    expect(presetDisplayText({ id: 'constructor' }, t)).toEqual({ name: 'constructor' })
  })
})

describe('roster copy publication', () => {
  it('publishes the declared copy on every row list and resolve return', async () => {
    const ctx = await setup()
    await declare(ctx, { id: 'standard', copy: STANDARD_COPY, plugins: [] })
    await declare(ctx, { id: 'mine', name: '我的模式', plugins: [] })
    expect((await ctx.agentPresets.list()).find(row => row.id === 'standard')?.copy).toEqual(STANDARD_COPY)
    expect((await ctx.agentPresets.list()).find(row => row.id === 'mine')?.copy).toBeUndefined()
    expect(await ctx.agentPresets.resolve('standard')).toEqual({ id: 'standard', copy: STANDARD_COPY })
    expect(await ctx.agentPresets.resolve('mine')).toEqual({ id: 'mine' })
  })
})
