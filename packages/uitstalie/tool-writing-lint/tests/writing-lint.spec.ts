import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { lintFiles } from '../src/lint.ts'
import { WRITING_LINT_TOOL_NAME, writingLintTool } from '../src/tool.ts'

async function file(content: string, name = 'page.md'): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'writing-lint-'))
  const path = join(directory, name)
  await writeFile(path, content)
  return path
}

const CLICHE = '我们建议先做这个。\n'
const CLEAN = '# 结果\n\n本页说明结果。\n'

describe('writing_lint tool', () => {
  it('exposes the model-facing name and required files parameter', () => {
    const tool = writingLintTool()
    expect(tool.name).toBe(WRITING_LINT_TOOL_NAME)
    expect(tool.name).toBe('writing_lint')
    const parameters = tool.parameters as { properties?: Record<string, unknown>; required?: string[] }
    expect(parameters.properties?.files).toMatchObject({ type: 'array' })
    expect(parameters.required).toContain('files')
  })

  it('reports a cliche hit with structured counts', async () => {
    const report = await lintFiles({ files: [await file(CLICHE)] })
    expect(report.totalErrors).toBeGreaterThan(0)
    const hits = report.results[0]?.hits ?? []
    expect(hits.some(hit => hit.check === 'word.cliche')).toBe(true)
    expect(report.results[0]?.counts.error).toBe(report.totalErrors)
  })

  it('returns a clean report without errors', async () => {
    const report = await lintFiles({ files: [await file(CLEAN)] })
    expect(report.totalErrors).toBe(0)
    expect(report.results[0]?.counts.error).toBe(0)
  })

  it('rejects an empty file list and missing targets', async () => {
    await expect(lintFiles({ files: [] })).rejects.toBeInstanceOf(ToolArgsError)
    await expect(lintFiles({ files: ['/nonexistent/writing-lint-page.html'] })).rejects.toBeInstanceOf(ToolArgsError)
  })

  it('rejects an unreadable rule set with a clear failure', async () => {
    const rules = await file('rules: [unclosed', 'rules.yaml')
    await expect(lintFiles({ files: [await file(CLEAN)], rules }))
      .rejects.toThrow(/writing_lint: checker failed/)
    await expect(lintFiles({ files: [await file(CLEAN)], rules: '/nonexistent/rules.yaml' }))
      .rejects.toBeInstanceOf(ToolArgsError)
  })
})
