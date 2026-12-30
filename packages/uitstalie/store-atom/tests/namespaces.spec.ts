/**
 * The reserved managed-memory prefix: the store tool may query it but never
 * write or remove it, while the store service still can.
 */
import { expect, test } from 'vitest'
import {
  isMemoryPath,
  isProjectsPath,
  MAX_TERMS_ENTRIES,
  PROJECTION_HEADERS,
  projectionBodyDigest,
  renderProjectionDocument,
  TERMS_DOCUMENT_HEADER,
  validateNamespaceContent,
} from '../src/namespaces.ts'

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

test('a skill with a BOM prefix or a non-mapping frontmatter is judged on its content', () => {
  expect(() => {
    validateNamespaceContent('skills/example/SKILL.md', '\uFEFF---\nname: example\ndescription: One example.\n---\nBody.\n')
  }).not.toThrow()
  expect(() => {
    validateNamespaceContent('skills/example/SKILL.md', '---\n- not\n- a mapping\n---\nBody.\n')
  }).toThrow('frontmatter must be a YAML mapping')
})

test('a skill name must be lower-case hyphenated and legacy frontmatter keys are refused', () => {
  expect(() => {
    validateNamespaceContent('skills/example/SKILL.md', '---\nname: Bad Name\ndescription: X.\n---\n')
  }).toThrow('lowercase words joined by single hyphens')
  expect(() => {
    validateNamespaceContent('skills/example/SKILL.md', '---\nname: example\ndescription: X.\nuserInvocable: true\n---\n')
  }).toThrow('is unsupported')
})

test('recognizes the projects root and its descendants', () => {
  expect(isProjectsPath('projects')).toBe(true)
  expect(isProjectsPath('projects/terms.md')).toBe(true)
  expect(isProjectsPath('project')).toBe(false)
  expect(isProjectsPath('rules/projects.md')).toBe(false)
})

test('project records accept only the four named documents', () => {
  expect(() => { validateNamespaceContent('projects/other.md', 'x') }).toThrow('a project record is one of')
  expect(() => { validateNamespaceContent('projects', 'x') }).toThrow('a project record is one of')
})

test('terms documents validate their header, entry lines, and term limit', () => {
  const valid = [
    TERMS_DOCUMENT_HEADER,
    '# 工作区术语',
    '',
    '<!-- note -->',
    '- 打印 → [ArchiveCleanup] 归档清理日志行｜证据：journal 2026-12-10｜确认：2026-12-10',
    '- 打印二 → 目标｜证据：file:1｜确认：2026-12-10 session-1/seq-2',
  ].join('\n')
  expect(() => { validateNamespaceContent('projects/terms.md', valid) }).not.toThrow()
  expect(() => { validateNamespaceContent('projects/terms.md', '# no header') })
    .toThrow('must start with')
  expect(() => { validateNamespaceContent('projects/terms.md', `${TERMS_DOCUMENT_HEADER}\n- not an entry\n`) })
    .toThrow('is not a term entry')
  const many = [TERMS_DOCUMENT_HEADER, ...Array.from({ length: MAX_TERMS_ENTRIES + 1 }, (_, index) =>
    `- term${String(index)} → target｜证据：e｜确认：2026-12-10`)].join('\n')
  expect(() => { validateNamespaceContent('projects/terms.md', many) }).toThrow(`at most ${String(MAX_TERMS_ENTRIES)} terms`)
})

test('generated projections keep their header, digest line, and body digest', () => {
  const rendered = renderProjectionDocument('decisions', '# 工作区决策\n\n- row\n')
  expect(rendered.startsWith(`${PROJECTION_HEADERS.decisions}\n<!-- body-sha256: `)).toBe(true)
  expect(rendered).toContain(projectionBodyDigest('# 工作区决策\n\n- row\n'))
  expect(() => { validateNamespaceContent('projects/decisions.md', rendered) }).not.toThrow()
  expect(() => { validateNamespaceContent('projects/decisions.md', rendered.replace(PROJECTION_HEADERS.decisions, '<!-- wrong -->')) })
    .toThrow('must start with')
  expect(() => { validateNamespaceContent('projects/decisions.md', `${PROJECTION_HEADERS.decisions}\nbody`) })
    .toThrow('needs a digest line')
  expect(() => { validateNamespaceContent('projects/decisions.md', `${PROJECTION_HEADERS.decisions}\n<!-- body-sha256: nope -->\nbody`) })
    .toThrow('needs a digest line')
  expect(() => { validateNamespaceContent('projects/decisions.md', PROJECTION_HEADERS.decisions) })
    .toThrow('needs a digest line')
  expect(() => { validateNamespaceContent('projects/decisions.md', `${PROJECTION_HEADERS.decisions}\n<!-- body-sha256: ${projectionBodyDigest('')} -->`) })
    .not.toThrow()
  expect(() => { validateNamespaceContent('projects/decisions.md', rendered.replace('- row', '- edited')) })
    .toThrow('body digest does not match')
  const empty = renderProjectionDocument('state', '')
  expect(() => { validateNamespaceContent('projects/state.md', empty) }).not.toThrow()
  const outputs = renderProjectionDocument('outputs', 'x\n')
  expect(() => { validateNamespaceContent('projects/outputs.md', outputs) }).not.toThrow()
})
