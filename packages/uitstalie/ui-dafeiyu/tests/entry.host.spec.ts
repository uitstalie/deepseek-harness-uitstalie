/**
 * The host entry beside the browser half: an empty plugin body (the row loads
 * through this package, all behavior is in `./client`), and the section
 * identity both halves share.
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

test('publishes the FWK core page and .dsh child-slot identity the browser half registers', () => {
  expect(section.FWK_CORE_BUNDLE).toBe('@deepseek-ai/dsh-uitstalie-fwk-core')
  expect(section.FWK_CORE_DSH_SLOT).toBe('fwkCore.dsh')
})
