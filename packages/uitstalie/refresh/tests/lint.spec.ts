/**
 * Unit tests for the deterministic P1-P9 mechanical format lint.
 */
import { describe, expect, test } from 'vitest'
import { lintDocument } from '../src/lint.ts'

const DOCS_DIR = '.dsh/workspace/docs'
const DOCS_LINK = 'docs'

const AGENTS_VALID = [
  '# AGENTS',
  '',
  '## Conventions',
  'Read [.dsh/workspace/index.md](.dsh/workspace/index.md) before changing conventions, because it maps workspace rules.',
  '',
  '## Layout',
  'Keep detailed rules in dedicated workspace documents.',
  '',
].join('\n')

const INDEX_VALID = [
  '# Workspace index',
  '',
  '## Documentation',
  '### Writing standards',
  `- [Documentation style](${DOCS_LINK}/writing-style.md): read before editing a published document.`,
  '',
].join('\n')

const encoder = new TextEncoder()

function bytes(text: string): Uint8Array {
  return encoder.encode(text)
}

async function lint(
  path: string,
  content: string | Uint8Array,
  files: Record<string, string> = {},
): Promise<ReturnType<typeof lintDocument>> {
  return await lintDocument({
    path,
    bytes: typeof content === 'string' ? bytes(content) : content,
    fileExists: async (relativePath: string) => files[relativePath] !== undefined,
  })
}

function ruleIds(diagnostics: Awaited<ReturnType<typeof lintDocument>>): string[] {
  return diagnostics.map(diagnostic => diagnostic.ruleId)
}

describe('project_overview P1-P9 lint', () => {
  test('valid documents pass all rules', async () => {
    expect(await lint('AGENTS.md', AGENTS_VALID, { '.dsh/workspace/index.md': INDEX_VALID })).toEqual([])
    expect(await lint('.dsh/workspace/index.md', INDEX_VALID, { [`${DOCS_DIR}/writing-style.md`]: 'doc' })).toEqual([])
  })

  test('P1 rejects non-owned path, invalid UTF-8, and NUL bytes', async () => {
    expect(ruleIds(await lint('other.md', AGENTS_VALID))).toContain('P1')
    expect(ruleIds(await lint('AGENTS.md', new Uint8Array([0xff, 0xfe])))).toContain('P1')
    const nul = await lint('AGENTS.md', new Uint8Array([0x23, 0x20, 0x41, 0x0a, 0x00]))
    expect(ruleIds(nul)).toContain('P1')
    expect(nul[0]?.line).toBe(2)
  })

  test('P2 rejects CRLF, missing trailing newline, and extra trailing newline', async () => {
    const crlf = await lint('AGENTS.md', AGENTS_VALID.replace(/\n/gu, '\r\n'))
    expect(ruleIds(crlf)).toContain('P2')
    expect(ruleIds(await lint('AGENTS.md', AGENTS_VALID.slice(0, -1)))).toContain('P2')
    const extra = await lint('AGENTS.md', `${AGENTS_VALID}\n`)
    expect(ruleIds(extra)).toContain('P2')
  })

  test('P3 rejects hard-wrapped prose paragraphs but allows headings, lists, tables, and fences', async () => {
    const wrapped = '# AGENTS\n\n## Conventions\nFirst prose line\nSecond prose line\n'
    const wrappedDiagnostics = await lint('AGENTS.md', wrapped)
    const p3 = wrappedDiagnostics.filter(diagnostic => diagnostic.ruleId === 'P3')
    expect(p3).toHaveLength(1)
    expect(p3[0]?.line).toBe(5)
    const structural = [
      '# AGENTS',
      '',
      '## Conventions',
      '- list item one',
      '  indented continuation',
      '',
      '| column | value |',
      '| --- | --- |',
      '',
      '```text',
      'first code line',
      'second code line',
      '```',
      '',
    ].join('\n')
    const structuralDiagnostics = await lint('AGENTS.md', structural)
    expect(structuralDiagnostics.some(diagnostic => diagnostic.ruleId === 'P3')).toBe(false)
  })

  test('P4 requires unique H1 first, no skipped heading levels, and non-empty heading text', async () => {
    expect(ruleIds(await lint('AGENTS.md', '## Only H2\n'))).toContain('P4')
    const twoH1 = '# First\n\n# Second\n'
    expect((await lint('AGENTS.md', twoH1)).filter(d => d.ruleId === 'P4').length).toBeGreaterThanOrEqual(1)
    const skipped = '# AGENTS\n\n## Section\n\n#### Deep\n'
    const skippedDiagnostics = await lint('AGENTS.md', skipped)
    expect(skippedDiagnostics.some(diagnostic => diagnostic.ruleId === 'P4' && diagnostic.line === 5)).toBe(true)
    const empty = '# AGENTS\n\n##\n'
    expect(ruleIds(await lint('AGENTS.md', empty))).toContain('P4')
    expect(ruleIds(await lint('AGENTS.md', '\n\n'))).toContain('P4')
  })

  test('P5 rejects an unclosed fenced code block', async () => {
    const unclosed = '# AGENTS\n\n## Conventions\n```markdown\ncode\n'
    const diagnostics = await lint('AGENTS.md', unclosed)
    const p5 = diagnostics.filter(diagnostic => diagnostic.ruleId === 'P5')
    expect(p5).toHaveLength(1)
    expect(p5[0]?.line).toBe(4)
  })

  test('P6 requires AGENTS.md to link to .dsh/workspace/index.md', async () => {
    const missing = '# AGENTS\n\n## Conventions\nKeep the guide brief.\n'
    expect(ruleIds(await lint('AGENTS.md', missing))).toContain('P6')
    const linked = '# AGENTS\n\n## Conventions\nRead [the index](./.dsh/workspace/index.md#top).\n'
    expect(ruleIds(await lint('AGENTS.md', linked))).not.toContain('P6')
    const codeOnly = '# AGENTS\n\n## Conventions\nSee `[index](.dsh/workspace/index.md)` in code.\n'
    expect(ruleIds(await lint('AGENTS.md', codeOnly))).toContain('P6')
  })

  test('P7 rejects legacy managed guide region markers', async () => {
    const legacy = '# AGENTS\n\n## Conventions\n<!-- workspace-index:begin -->\n- generated\n<!-- workspace-index:end -->\n'
    const diagnostics = await lint('AGENTS.md', legacy)
    expect(diagnostics.filter(d => d.ruleId === 'P7')).toHaveLength(2)
  })

  test('P8 requires index local links to resolve to existing files under .dsh/workspace/docs/', async () => {
    const index = `# Workspace index\n\n## Docs\n- [Missing](${DOCS_LINK}/missing.md): read it.\n`
    const missing = await lint('.dsh/workspace/index.md', index, {})
    expect(ruleIds(missing)).toContain('P8')
    const diagnostic = missing.find(entry => entry.ruleId === 'P8')
    expect(diagnostic?.line).toBe(4)
    expect(diagnostic?.message).toContain(`${DOCS_DIR}/missing.md`)
    expect(diagnostic?.guidance).toContain('Create the linked document')
    const outside = '# Workspace index\n\n## Docs\n- [AGENTS](../../AGENTS.md): read it.\n'
    const outsideDiagnostics = await lint('.dsh/workspace/index.md', outside, { 'AGENTS.md': 'x' })
    expect(outsideDiagnostics.some(entry => entry.ruleId === 'P8' && entry.message.includes('does not resolve under .dsh/workspace/docs/'))).toBe(true)
    const escaping = '# Workspace index\n\n## Docs\n- [Escape](../../../../etc/passwd): read it.\n'
    const escapingDiagnostics = await lint('.dsh/workspace/index.md', escaping, {})
    expect(escapingDiagnostics.some(entry => entry.ruleId === 'P8' && entry.message.includes('escapes the workspace'))).toBe(true)
    const existing = `# Workspace index\n\n## Docs\n- [Style](${DOCS_LINK}/style.md): read it.\n`
    expect(ruleIds(await lint('.dsh/workspace/index.md', existing, { [`${DOCS_DIR}/style.md`]: 'doc' }))).not.toContain('P8')
  })

  test('P9 requires each index list item to contain a link and non-empty descriptive text', async () => {
    const files = { [`${DOCS_DIR}/style.md`]: 'doc' }
    const noLink = '# Workspace index\n\n## Docs\n- plain item without link\n'
    expect(ruleIds(await lint('.dsh/workspace/index.md', noLink, files))).toContain('P9')
    const noDescription = `# Workspace index\n\n## Docs\n- [Style](${DOCS_LINK}/style.md):\n`
    expect(ruleIds(await lint('.dsh/workspace/index.md', noDescription, files))).toContain('P9')
    const valid = `# Workspace index\n\n## Docs\n- [Style](${DOCS_LINK}/style.md): read before editing.\n`
    expect(ruleIds(await lint('.dsh/workspace/index.md', valid, files))).not.toContain('P9')
  })

  test('does not enforce content or organization rules that require semantic judgment', async () => {
    const semantic = [
      '# AGENTS',
      '',
      '## Conventions',
      'This sentence is not an imperative and invents whatever rule it likes, while linking [index](.dsh/workspace/index.md).',
      '',
    ].join('\n')
    expect(await lint('AGENTS.md', semantic)).toEqual([])
  })
})
