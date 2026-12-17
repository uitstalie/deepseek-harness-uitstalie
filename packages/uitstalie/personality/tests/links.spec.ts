/**
 * Link tests: the default role → output-style slot table, partial overrides,
 * explicit failures for unknown roles and slots, and slot selection.
 */
import { expect, test } from 'vitest'
import {
  DEFAULT_OUTPUT_STYLE_LINKS,
  PersonalityLinkError,
  outputStyleSlotFor,
  resolveOutputStyleLinks,
} from '../src/links.ts'

test('the default link table reproduces the historical role selection', () => {
  expect(resolveOutputStyleLinks(undefined)).toEqual(DEFAULT_OUTPUT_STYLE_LINKS)
  expect(outputStyleSlotFor('super', DEFAULT_OUTPUT_STYLE_LINKS)).toBe('super')
  expect(outputStyleSlotFor('agent', DEFAULT_OUTPUT_STYLE_LINKS)).toBe('ordinary')
  expect(outputStyleSlotFor('subagent', DEFAULT_OUTPUT_STYLE_LINKS)).toBe('ordinary')
  expect(outputStyleSlotFor(undefined, DEFAULT_OUTPUT_STYLE_LINKS)).toBe('ordinary')
})

test('partial overrides replace only the named role links', () => {
  const links = resolveOutputStyleLinks({ super: 'ordinary' })
  expect(links).toEqual({ ...DEFAULT_OUTPUT_STYLE_LINKS, super: 'ordinary' })
  const swapped = resolveOutputStyleLinks({ super: 'ordinary', agent: 'super' })
  expect(outputStyleSlotFor('super', swapped)).toBe('ordinary')
  expect(outputStyleSlotFor('agent', swapped)).toBe('super')
  expect(outputStyleSlotFor('subagent', swapped)).toBe('ordinary')
})

test('unknown roles, unknown slots, and non-mapping values fail explicitly', () => {
  expect(() => resolveOutputStyleLinks({ boss: 'super' }))
    .toThrow(PersonalityLinkError)
  expect(() => resolveOutputStyleLinks({ boss: 'super' })).toThrow(/unknown role/u)
  expect(() => resolveOutputStyleLinks({ super: 'fancy' })).toThrow(/unknown slot/u)
  expect(() => resolveOutputStyleLinks([] as never)).toThrow(/must be a mapping/u)
  expect(() => outputStyleSlotFor('boss', DEFAULT_OUTPUT_STYLE_LINKS)).toThrow(/has no output-style link/u)
})
