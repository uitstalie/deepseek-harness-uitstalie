/**
 * The host entry beside the browser half: an empty plugin body and the
 * settings-section identities shared by both halves.
 */
import { expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as hostEntry from '../src/index.ts'
import * as section from '../src/section.ts'

test('the host entry is a loadable, inert plugin body', async () => {
  const ctx = new Context()
  await ctx.plugin(hostEntry).await()
  expect(() => { hostEntry.apply() }).not.toThrow()
  await ctx.fiber.dispose()
})

test('publishes the settings section identities the browser half registers', () => {
  expect(section.OUTPUT_STYLE_SETTINGS_SECTION).toBe('output-style')
  expect(section.OUTPUT_STYLE_SETTINGS_ORDER).toBe(200)
  expect(section.WRITING_RULES_SETTINGS_SECTION).toBe('writing-rules')
  expect(section.WRITING_RULES_SETTINGS_ORDER).toBe(210)
})
