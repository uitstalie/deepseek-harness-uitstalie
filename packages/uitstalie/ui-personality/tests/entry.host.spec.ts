/**
 * The host entry beside the browser half: an empty plugin body and the
 * personality bundle page identity shared by both halves.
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

test('publishes the personality bundle package and tab identities the browser half registers', () => {
  expect(section.PERSONALITY_BUNDLE_PACKAGE).toBe('@deepseek-ai/dsh-uitstalie-personality')
  expect(section.PERSONALITY_PAGE_TABS).toEqual(['output-style', 'writing-rules', 'persona-card'])
})
