/**
 * The reserved managed-memory prefix: the store tool may query it but never
 * write or remove it, while the store service still can.
 */
import { expect, test } from 'vitest'
import { isMemoryPath, validateNamespaceContent } from '../src/namespaces.ts'

test('recognizes the memory root and its descendants', () => {
  expect(isMemoryPath('memory')).toBe(true)
  expect(isMemoryPath('memory/sessions/MEMORY.md')).toBe(true)
  expect(isMemoryPath('memory/')).toBe(true)
})

test('is case-insensitive because case-insensitive filesystems alias the prefix', () => {
  expect(isMemoryPath('Memory/sessions/MEMORY.md')).toBe(true)
  expect(isMemoryPath('MEMORY')).toBe(true)
})

test('does not match a sibling whose name merely starts with memory', () => {
  expect(isMemoryPath('memoryx')).toBe(false)
  expect(isMemoryPath('memory-backup/x.md')).toBe(false)
  expect(isMemoryPath('rules/memory.md')).toBe(false)
})

test('a skill with a valid frontmatter block passes the write check', () => {
  expect(() => {
    validateNamespaceContent('skills/example/SKILL.md', [
      '---',
      'name: example',
      'description: One example skill.',
      '---',
      '',
      'Body.',
    ].join('\n'))
  }).not.toThrow()
})

test('a missing frontmatter block is reported as missing, not as a YAML error', () => {
  expect(() => {
    validateNamespaceContent('skills/example/SKILL.md', 'No frontmatter here.')
  }).toThrow('starts with a YAML frontmatter block')
})

test('a present but malformed frontmatter block reports the YAML error instead of "missing"', () => {
  const malformed = ['---', 'name: [unclosed', 'description: broken', '---', '', 'Body.'].join('\n')

  let message = ''
  try {
    validateNamespaceContent('skills/example/SKILL.md', malformed)
  } catch (error: unknown) {
    message = error instanceof Error ? error.message : String(error)
  }
  expect(message).toContain('frontmatter is not valid YAML')
  expect(message).not.toContain('starts with a YAML frontmatter block')
})
