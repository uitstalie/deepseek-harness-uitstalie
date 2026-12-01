/**
 * Profile-section rendering tests: preamble, four groups, kind order, empty
 * input, and id order.
 */
import { expect, test } from 'vitest'
import type { PersonalityEntry } from '../src/global-store.ts'
import { PROFILE_PREAMBLE, renderPersonalitySection } from '../src/profile-prompt.ts'

/** One entry fixture. */
function entry(kind: PersonalityEntry['kind'], name: string, text: string): PersonalityEntry {
  return { id: `${kind}.${name}`, kind, text }
}

test('renders an empty profile as an empty section', () => {
  expect(renderPersonalitySection([])).toBe('')
})

test('renders the four groups in order, each with its own kinds', () => {
  const text = renderPersonalitySection([
    entry('style', 'format', '先给结论。'),
    entry('preference', 'scope', '只做点名对象。'),
    entry('understanding', 'terse', '常用短句。'),
    entry('identity', 'role', '独立开发者。'),
    entry('character', 'blunt', '说话直。'),
    entry('value', 'evidence', '只认证据。'),
    entry('opinion', 'registry', '注册表排序不是运行链。'),
    entry('style', 'language', '用中文回答。'),
  ])
  expect(text.startsWith(PROFILE_PREAMBLE)).toBe(true)
  const headings = ['Who you are:', 'How you think:', 'How you respond:', 'How you read this user:']
  const positions = headings.map(heading => text.indexOf(heading))
  expect(positions.every(position => position >= 0)).toBe(true)
  expect(positions).toEqual([...positions].sort((left, right) => left - right))
  // Kind order inside a group, then id order.
  expect(text.indexOf('- 独立开发者。')).toBeLessThan(text.indexOf('- 说话直。'))
  expect(text.indexOf('- 只认证据。')).toBeLessThan(text.indexOf('- 注册表排序不是运行链。'))
  expect(text.indexOf('- 只做点名对象。')).toBeLessThan(text.indexOf('- 先给结论。'))
  expect(text.indexOf('- 先给结论。')).toBeLessThan(text.indexOf('- 用中文回答。'))
  expect(text.indexOf('- 常用短句。')).toBeGreaterThan(text.indexOf('How you read this user:'))
})

test('collapses whitespace in one entry', () => {
  expect(renderPersonalitySection([entry('style', 'language', '  one   line  ')])).toContain('- one line')
})
