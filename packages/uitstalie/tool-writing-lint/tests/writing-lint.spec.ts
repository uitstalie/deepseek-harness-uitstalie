import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { strToU8, zipSync } from 'fflate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolArgsError, type ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { DocumentExtractionError, extractDocumentText } from '../src/extract.ts'
import * as WritingLintPlugin from '../src/index.ts'
import { DEFAULT_RULES_PATH, LINT_SCRIPT_PATH, lintFiles } from '../src/lint.ts'
import { WRITING_LINT_TOOL_NAME, writingLintTool } from '../src/tool.ts'

const run = promisify(execFile)

const signal = new AbortController().signal

async function file(content: string | Uint8Array, name = 'page.md'): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'writing-lint-'))
  const path = join(directory, name)
  await writeFile(path, content)
  return path
}

const CLICHE = '我们建议先做这个。\n'
const CLEAN = '# 结果\n\n本页说明结果。\n'
const DOCX_XML = '<?xml version="1.0" encoding="UTF-8"?>'
  + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
  + '<w:p><w:r><w:t>&#25105;们建议先做这个。</w:t></w:r></w:p>'
  + '<w:p><w:r><w:t>第二段正常。</w:t></w:r></w:p>'
  + '</w:body></w:document>'

function findCheck(report: Awaited<ReturnType<typeof lintFiles>>, check: string): number {
  return report.results.flatMap(result => result.hits).filter(hit => hit.check === check).length
}

/** Run one tool execution with an isolated DSH_HOME. */
async function runTool(home: string, page: string): Promise<Record<string, unknown>> {
  vi.stubEnv('DSH_HOME', home)
  try {
    const tool = writingLintTool()
    return await tool.execute({ files: [page] }, { signal } as never) as Record<string, unknown>
  } finally {
    vi.unstubAllEnvs()
  }
}

/** Write a WRITING_RULES.yaml under an isolated home. */
async function writeRules(home: string, text: string): Promise<void> {
  const directory = join(home, 'personality')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'WRITING_RULES.yaml'), text, 'utf8')
}

interface LintToolValue {
  readonly totalErrors: number
  readonly results: {
    readonly file: string
    readonly type: string
    readonly counts: { readonly error: number; readonly warn: number; readonly info: number }
    readonly hits: readonly {
      readonly line: number
      readonly severity: string
      readonly check: string
      readonly message: string
    }[]
  }[]
  readonly promptOnly: readonly string[]
  readonly writingRules: {
    readonly status: string
    readonly residentCount: number
    readonly onDemand: readonly { readonly id: string; readonly text: string }[]
    readonly error?: string
  }
}

interface ToolInvocation {
  readonly isError: boolean
  readonly text: string
  readonly value?: LintToolValue
}

/** Mount the plugin on a real tool registry and execute one model call. */
async function callRegistered(args: Record<string, unknown>, home?: string): Promise<ToolInvocation> {
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(WritingLintPlugin)
    if (home !== undefined) vi.stubEnv('DSH_HOME', home)
    const batch = await ctx.tools.execute({
      signal,
      calls: [{
        type: 'tool-call',
        id: 'writing-lint-call' as never,
        name: WRITING_LINT_TOOL_NAME,
        arguments: JSON.stringify(args),
      }],
    })
    const result: ToolExecutionResult | undefined = batch.results[0]?.result
    if (result === undefined) throw new Error('writing_lint settled no result')
    const text = result.content.filter(block => block.type === 'text').map(block => block.text).join('')
    if (result.isError) return { isError: true, text }
    return { isError: false, text, value: JSON.parse(JSON.stringify(result.value)) as LintToolValue }
  } finally {
    vi.unstubAllEnvs()
    await ctx.fiber.dispose()
  }
}

/** The prompt_only list the shipped asset declares, parsed at test time. */
async function assetPromptOnly(): Promise<string[]> {
  const parsed = parseYaml(await readFile(DEFAULT_RULES_PATH, 'utf8')) as { prompt_only?: unknown }
  const promptOnly = parsed.prompt_only
  if (!Array.isArray(promptOnly) || promptOnly.some(rule => typeof rule !== 'string')) {
    throw new Error('bundled rules.yaml has no string prompt_only list')
  }
  return promptOnly as string[]
}

/** The lines the model receives between the prompt_only header and the next block. */
function renderedPromptOnlyLines(text: string): string[] {
  const lines = text.split('\n')
  const start = lines.findIndex(line => line.startsWith('prompt_only:'))
  if (start < 0) return []
  const delivered: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('  - ')) break
    delivered.push(line)
  }
  return delivered
}

/** A copy of the bundled rules with its prompt_only section replaced by `section` (empty removes it). */
async function customRules(section: string, name: string): Promise<string> {
  const bundled = await readFile(DEFAULT_RULES_PATH, 'utf8')
  const pattern = /^prompt_only:\n(?:  - .*\n)+/mu
  expect(pattern.test(bundled)).toBe(true)
  return file(bundled.replace(pattern, section === '' ? '' : `${section}\n`), name)
}

describe('writing_lint tool', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('exposes the model-facing name and required files parameter', () => {
    const tool = writingLintTool()
    expect(tool.name).toBe(WRITING_LINT_TOOL_NAME)
    expect(tool.name).toBe('writing_lint')
    const parameters = tool.parameters as { properties?: Record<string, unknown>; required?: string[] }
    expect(parameters.properties?.files).toMatchObject({ type: 'array' })
    expect(parameters.required).toContain('files')
    expect(tool.description).toContain('Every agent must run this before delivering a non-code document')
    expect(tool.description).toContain('fix every error before delivery; warnings are advisory')
    expect(tool.description).toContain('Markdown, HTML, plain text')
    expect(tool.description).toContain('Word .docx, PowerPoint .pptx, Excel .xlsx')
    expect(tool.description).toContain('Legacy .doc, PDF, and other unsupported formats fail explicitly')
    expect(tool.description).toContain('Dialogue replies are not linted')
  })

  it('registers and withdraws writing_lint with its plugin row without the personality plugin', async () => {
    const ctx = new Context()
    try {
      await mountAgentLoopTestDependencies(ctx)
      const fiber = await ctx.plugin(WritingLintPlugin)
      expect(ctx.tools.getAll().map(tool => tool.name)).toContain('writing_lint')

      await fiber.dispose()
      expect(ctx.tools.getAll().map(tool => tool.name)).not.toContain('writing_lint')

      const restored = await ctx.plugin(WritingLintPlugin)
      expect(ctx.tools.getAll().map(tool => tool.name)).toContain('writing_lint')
      await restored.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reports a cliche hit with structured counts', async () => {
    const report = await lintFiles({ files: [await file(CLICHE)] })
    expect(report.totalErrors).toBeGreaterThan(0)
    const hits = report.results[0]?.hits ?? []
    expect(hits.some(hit => hit.check === 'word.cliche')).toBe(true)
    expect(report.results[0]?.counts.error).toBe(report.totalErrors)
  })

  it('reports non-resident enabled writing rules without changing lint counts or results', async () => {
    const home = await mkdtemp(join(tmpdir(), 'writing-lint-home-'))
    try {
      const rules = Array.from({ length: 22 }, (_, index) => ({
        id: `rule-${String(index).padStart(2, '0')}`,
        text: `规则 ${String(index)}。`,
        enabled: true,
        order: index,
      }))
      rules.push({ id: 'disabled-rule', text: '禁用规则。', enabled: false, order: 999 })
      await writeRules(home, `version: 1\nrules:\n${rules.map(rule =>
        `  - id: ${rule.id}\n    text: ${rule.text}\n    enabled: ${String(rule.enabled)}\n    order: ${String(rule.order)}`).join('\n')}\n`)
      const page = await file(CLICHE)
      vi.stubEnv('DSH_HOME', home)
      const tool = writingLintTool()
      const result = await tool.execute({ files: [page] }, { signal } as never) as {
        totalErrors: number
        results: unknown[]
        writingRules: { status: string; residentCount: number; onDemand: { id: string; text: string }[] }
      }
      expect(result.totalErrors).toBeGreaterThan(0)
      expect(result.results).toHaveLength(1)
      expect(result.writingRules.status).toBe('ok')
      expect(result.writingRules.residentCount).toBe(20)
      expect(result.writingRules.onDemand.map(rule => rule.id)).toEqual(['rule-20', 'rule-21'])
      expect(result.writingRules.onDemand.some(rule => rule.id === 'disabled-rule')).toBe(false)
    } finally {
      vi.unstubAllEnvs()
      await rm(home, { recursive: true, force: true })
    }
  })

  it('treats a missing WRITING_RULES.yaml as no extra rules and reports a corrupt file explicitly', async () => {
    const home = await mkdtemp(join(tmpdir(), 'writing-lint-home-'))
    try {
      const page = await file(CLEAN)
      const missing = await runTool(home, page) as {
        writingRules: { status: string; residentCount: number; onDemand: unknown[] }
      }
      expect(missing.writingRules).toMatchObject({ status: 'ok', residentCount: 0, onDemand: [] })

      await writeRules(home, 'rules: nope\n')
      const corrupt = await runTool(home, page) as {
        writingRules: { status: string; onDemand: unknown[]; error?: string }
      }
      expect(corrupt.writingRules.status).toBe('unavailable')
      expect(corrupt.writingRules.onDemand).toEqual([])
      expect(corrupt.writingRules.error).toContain('WRITING_RULES.yaml exists but could not be read')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('returns a clean report without errors', async () => {
    const report = await lintFiles({ files: [await file(CLEAN)] })
    expect(report.totalErrors).toBe(0)
    expect(report.results[0]?.counts.error).toBe(0)
  })

  it('checks visible HTML text and excludes script, style, and comments', async () => {
    const page = await file(
      '<html><head><style>.x{content:"建议我们"}</style>'
      + '<script>const note = "我们建议先做这个。";</script></head>'
      + '<body><!-- 建议 --><p>本页说明结果。</p></body></html>',
      'page.html',
    )
    const report = await lintFiles({ files: [page] })
    expect(findCheck(report, 'word.cliche')).toBe(0)
    expect(findCheck(report, 'spec.font')).toBeGreaterThan(0)
    const visible = await file('<html><body><p>我们建议先做这个。</p></body></html>', 'visible.html')
    expect(findCheck(await lintFiles({ files: [visible] }), 'word.cliche')).toBeGreaterThan(0)
  })

  it('keeps HTML scope windows while checking the new formats', async () => {
    const page = await file(
      '<html><body><div id="sheet-qwen"><p>降档码</p></div>'
      + '<div id="sheet-hmm"><p>降档码</p></div></body></html>',
      'scoped.html',
    )
    const report = await lintFiles({ files: [page] })
    expect(findCheck(report, 'word.jargon')).toBe(1)
  })

  it('checks plain text as text without Markdown structural checks', async () => {
    const report = await lintFiles({ files: [await file('我们建议先做这个。\n', 'notes.txt')] })
    expect(report.results[0]?.type).toBe('text')
    expect(findCheck(report, 'word.cliche')).toBeGreaterThan(0)
    const clean = await lintFiles({ files: [await file('本页说明结果。\n', 'clean.txt')] })
    expect(clean.totalErrors).toBe(0)
  })

  it('extracts Word, PowerPoint, and Excel text and reports the original file name', async () => {
    const docx = await file(zipSync({ 'word/document.xml': strToU8(DOCX_XML) }), 'report.docx')
    const docxReport = await lintFiles({ files: [docx] })
    expect(docxReport.results[0]?.file).toBe(docx)
    expect(docxReport.results[0]?.type).toBe('text')
    expect(findCheck(docxReport, 'word.cliche')).toBeGreaterThan(0)

    const pptx = await file(zipSync({
      'ppt/slides/slide2.xml': strToU8('<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>第二页正常。</a:t></a:r></a:p></p:sld>'),
      'ppt/slides/slide1.xml': strToU8('<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>我们建议先做这个。</a:t></a:r></a:p></p:sld>'),
    }), 'deck.pptx')
    const pptxReport = await lintFiles({ files: [pptx] })
    expect(pptxReport.results[0]?.file).toBe(pptx)
    expect(findCheck(pptxReport, 'word.cliche')).toBeGreaterThan(0)

    const xlsx = await file(zipSync({
      'xl/sharedStrings.xml': strToU8('<sst><si><t>我们建议先做这个。</t></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8(
        '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c>'
        + '<c r="B1" t="inlineStr"><is><t>建议</t></is></c>'
        + '<c r="C1" t="str"><v>口径</v></c><c r="D1"><v>42</v></c>'
        + '<c r="E1" t="s"></c></row></sheetData></worksheet>',
      ),
    }), 'book.xlsx')
    const xlsxReport = await lintFiles({ files: [xlsx] })
    expect(xlsxReport.results[0]?.file).toBe(xlsx)
    expect(findCheck(xlsxReport, 'word.cliche')).toBeGreaterThan(0)
  })

  it('extracts Word headers, footers, tabs, line breaks, and XML entities', async () => {
    const docx = await file(zipSync({
      'word/document.xml': strToU8(
        '<w:document><w:body><w:p><w:r><w:t>&#25105;们</w:t><w:tab/>'
        + '<w:t>&amp;建议</w:t><w:br/><w:t>口径</w:t></w:r></w:p></w:body></w:document>',
      ),
      'word/header1.xml': strToU8('<w:hdr><w:p><w:r><w:t>页眉正常。</w:t></w:r></w:p></w:hdr>'),
      'word/footer1.xml': strToU8('<w:ftr><w:p><w:r><w:t>页脚正常。</w:t></w:r></w:p></w:ftr>'),
    }), 'parts.docx')
    const report = await lintFiles({ files: [docx] })
    expect(findCheck(report, 'word.cliche')).toBeGreaterThanOrEqual(3)
  })

  it('reports original paths for mixed extracted and text inputs', async () => {
    const docx = await file(zipSync({ 'word/document.xml': strToU8(DOCX_XML) }), 'mixed.docx')
    const markdown = await file(CLEAN, 'mixed.md')
    const report = await lintFiles({ files: [docx, markdown] })
    expect(report.results.map(result => result.file)).toEqual([docx, markdown])
    expect(report.results.map(result => result.type)).toEqual(['text', 'md'])
  })

  it('fails explicitly for unsupported formats instead of reading them as text', async () => {
    const legacy = await file('我们建议先做这个。', 'legacy.doc')
    await expect(lintFiles({ files: [legacy] })).rejects.toBeInstanceOf(ToolArgsError)
    await expect(lintFiles({ files: [legacy] })).rejects.toThrow(/unsupported format/)
    const pdf = await file('%PDF-1.4', 'report.pdf')
    await expect(lintFiles({ files: [pdf] })).rejects.toBeInstanceOf(ToolArgsError)
    const other = await file('plain', 'data.bin')
    await expect(lintFiles({ files: [other] })).rejects.toThrow(/supported: \.md, \.markdown, \.html, \.htm, \.txt, \.docx, \.pptx, \.xlsx/)
  })

  it('fails explicitly for corrupt, incomplete, textless, and invalid OOXML documents', async () => {
    const corrupt = await file('not a zip', 'corrupt.docx')
    await expect(lintFiles({ files: [corrupt] })).rejects.toMatchObject({
      name: 'DocumentExtractionError',
      code: 'WRITING_LINT_EXTRACTION_FAILED',
    })
    await expect(lintFiles({ files: [corrupt] })).rejects.toBeInstanceOf(DocumentExtractionError)
    const incomplete = await file(zipSync({ 'word/other.xml': strToU8('<w:document/>') }), 'incomplete.docx')
    await expect(lintFiles({ files: [incomplete] })).rejects.toThrow(/missing word\/document\.xml/)
    const textless = await file(zipSync({ 'word/document.xml': strToU8('<w:document><w:body><w:p/></w:body></w:document>') }), 'textless.docx')
    await expect(lintFiles({ files: [textless] })).rejects.toThrow(/no text found/)
    const badWorkbook = await file(zipSync({
      'xl/sharedStrings.xml': strToU8('<sst><si><t>normal</t></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row><c r="A1" t="s"><v>7</v></c></row></sheetData></worksheet>'),
    }), 'bad.xlsx')
    await expect(lintFiles({ files: [badWorkbook] })).rejects.toThrow(/invalid shared string index 7/)
    const noSlides = await file(zipSync({ 'ppt/presentation.xml': strToU8('<p:presentation/>') }), 'empty.pptx')
    await expect(lintFiles({ files: [noSlides] })).rejects.toThrow(/no slides found/)
    const noSheets = await file(zipSync({ 'xl/sharedStrings.xml': strToU8('<sst/>') }), 'empty.xlsx')
    await expect(lintFiles({ files: [noSheets] })).rejects.toThrow(/no worksheets found/)
    await expect(extractDocumentText('/nonexistent/writing-lint-missing.docx', 'docx'))
      .rejects.toMatchObject({ code: 'WRITING_LINT_EXTRACTION_FAILED' })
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

  it('returns the complete report when the checker output exceeds the pipe buffer', async () => {
    const lines = Array.from({ length: 2_000 }, () => 'P1 阶段把 JBA 的结果 -> 输出。\\n').join('')
    const report = await lintFiles({ files: [await file(lines, 'large.md')] })
    expect(report.results).toHaveLength(1)
    const result = report.results[0]!
    expect(result.hits.length).toBeGreaterThan(5_000)
    expect(result.counts.error + result.counts.warn + result.counts.info).toBe(result.hits.length)
  })

  it('reads a rule set passed with --rules instead of linting its path', async () => {
    // Any file name works: the checker is given the path rather than relying on a
    // copy named rules.yaml beside it.
    const rules = await file(await readFile(DEFAULT_RULES_PATH, 'utf8'), 'site-rules.yaml')
    const page = await file(CLEAN)

    let stdout: string
    try {
      ({ stdout } = await run(process.execPath, [LINT_SCRIPT_PATH, page, '--rules', rules, '--json']))
    } catch (error) {
      // A page with no findings exits 0; a rejection here is the failure to report.
      throw new Error(`checker rejected a clean page: ${String(error)}`)
    }

    const report = JSON.parse(stdout) as { results: unknown[] }
    expect(report.results).toHaveLength(1)
  })

  it('flags unexplained shorthand, stage labels, arrows, and compressed rows, and stays quiet after rewriting', async () => {
    const old = await file('P1 阶段把 JBA 和 WR 的结果 -> 输出，Phase 2 继续。\n', 'old.md')
    const report = await lintFiles({ files: [old] })
    const checks = new Set(report.results[0]?.hits.map(hit => hit.check))
    expect([...checks]).toEqual(expect.arrayContaining([
      'shorthand.stage',
      'shorthand.abbrev',
      'shorthand.symbol',
      'shorthand.code_line',
    ]))
    expect(report.results[0]?.hits.some(hit => hit.check === 'shorthand.abbrev' && hit.message.includes('JBA'))).toBe(true)

    const clean = await file('第一阶段先确认分析对象，再按步骤处理结果。\n', 'clean.md')
    const cleanReport = await lintFiles({ files: [clean] })
    expect(cleanReport.totalErrors).toBe(0)
    expect(cleanReport.results[0]?.counts.warn).toBe(0)
    expect(cleanReport.results[0]?.hits.some(hit => hit.check.startsWith('shorthand.'))).toBe(false)

    const paths = await file('查看 packages/sandbox/sandbox-policy 的说明。\n', 'paths.md')
    expect((await lintFiles({ files: [paths] })).results[0]?.hits.some(hit => hit.check === 'shorthand.path_flood')).toBe(true)

    const scheme = await file('# 标题\n\n前置说明。\n\nI1. 按步骤处理结果。\n', 'scheme.md')
    const schemeHits = (await lintFiles({ files: [scheme] })).results[0]?.hits ?? []
    expect(schemeHits.some(hit => hit.check === 'shorthand.code_line' && hit.message.startsWith('I1. —'))).toBe(true)

    const splitPaths = await file('先查看 a/b 的说明\n再查看 c/d 的说明\n', 'split-paths.md')
    expect((await lintFiles({ files: [splitPaths] })).results[0]?.hits.some(hit => hit.check === 'shorthand.path_flood')).toBe(false)
  })

  it('explains acronyms in parentheses without reporting a shorthand hit', async () => {
    const explained = await file('内部简称 JBA（分析器）在本页说明结果。\n', 'explained.md')
    const report = await lintFiles({ files: [explained] })
    expect(report.results[0]?.hits.some(hit => hit.check === 'shorthand.abbrev')).toBe(false)
  })
})

describe('writing_lint prompt-only rule delivery', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('delivers the complete bundled prompt_only list verbatim and in order in the model-visible result', async () => {
    const home = await mkdtemp(join(tmpdir(), 'writing-lint-home-'))
    try {
      const expected = await assetPromptOnly()
      expect(expected).toHaveLength(17)
      expect(new Set(expected).size).toBe(expected.length)
      const page = await file(CLEAN, 'clean.md')
      const invocation = await callRegistered({ files: [page] }, home)
      expect(invocation.isError).toBe(false)
      const value = invocation.value as LintToolValue
      expect(value.totalErrors).toBe(0)
      expect(value.results[0]?.counts.error).toBe(0)
      expect(value.promptOnly).toEqual(expected)
      expect(renderedPromptOnlyLines(invocation.text)).toEqual(expected.map(rule => `  - ${rule}`))
      for (const rule of expected) {
        expect(invocation.text.split(rule).length - 1).toBe(1)
      }
      expect(invocation.text).toContain('not machine-checked and not counted in errors, warnings, or hits')
      const hitChecks = value.results.flatMap(result => result.hits.map(hit => hit.check))
      expect(hitChecks.some(check => check.startsWith('prompt_only'))).toBe(false)
      expect(value.writingRules).toMatchObject({ status: 'ok', residentCount: 0, onDemand: [] })
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('still returns the report with errors, keeps all prompt_only rules, and leaves counts unchanged', async () => {
    const expected = await assetPromptOnly()
    const page = await file(CLICHE, 'errors.md')
    const clean = await file(CLEAN, 'zero.md')
    const home = await mkdtemp(join(tmpdir(), 'writing-lint-home-'))
    try {
      const errored = await callRegistered({ files: [page] }, home)
      expect(errored.isError).toBe(false)
      const errorValue = errored.value as LintToolValue
      expect(errorValue.totalErrors).toBeGreaterThan(0)
      expect(errorValue.totalErrors).toBe(errorValue.results[0]?.counts.error)
      expect(errorValue.promptOnly).toEqual(expected)
      expect(renderedPromptOnlyLines(errored.text)).toEqual(expected.map(rule => `  - ${rule}`))

      const zeroHits = await callRegistered({ files: [clean] }, home)
      expect(zeroHits.isError).toBe(false)
      const zeroValue = zeroHits.value as LintToolValue
      expect(zeroValue.totalErrors).toBe(0)
      expect(zeroValue.results[0]?.hits.filter(hit => hit.severity !== 'info')).toEqual([])
      expect(zeroValue.promptOnly).toEqual(expected)
      expect(renderedPromptOnlyLines(zeroHits.text)).toEqual(expected.map(rule => `  - ${rule}`))

      const filtered = await callRegistered({ files: [page], noInfo: true }, home)
      expect(filtered.isError).toBe(false)
      const filteredValue = filtered.value as LintToolValue
      expect(filteredValue.promptOnly).toEqual(expected)
      expect(filteredValue.results[0]?.hits.some(hit => hit.severity === 'info')).toBe(false)
      expect(renderedPromptOnlyLines(filtered.text)).toEqual(expected.map(rule => `  - ${rule}`))
      expect(filteredValue.totalErrors).toBe(errorValue.totalErrors)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('keeps every prompt_only rule when the per-file hit summary is capped at twenty', async () => {
    const expected = await assetPromptOnly()
    const page = await file('我们建议先做这个。\n'.repeat(40), 'many.md')
    const home = await mkdtemp(join(tmpdir(), 'writing-lint-home-'))
    try {
      const invocation = await callRegistered({ files: [page] }, home)
      expect(invocation.isError).toBe(false)
      const value = invocation.value as LintToolValue
      expect(value.results[0]?.hits.filter(hit => hit.severity !== 'info').length).toBeGreaterThan(20)
      expect(invocation.text.split('\n').filter(line => /^  [EW] /u.test(line))).toHaveLength(20)
      expect(value.promptOnly).toEqual(expected)
      expect(renderedPromptOnlyLines(invocation.text)).toEqual(expected.map(rule => `  - ${rule}`))
      for (const rule of expected) {
        expect(invocation.text.split(rule).length - 1).toBe(1)
      }
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('delivers bundled prompt_only rules independently of user writing rules that are present or corrupt', async () => {
    const expected = await assetPromptOnly()
    const home = await mkdtemp(join(tmpdir(), 'writing-lint-home-'))
    try {
      const page = await file(CLEAN, 'rules.md')
      const rules = Array.from({ length: 22 }, (_, index) => ({
        id: `rule-${String(index).padStart(2, '0')}`,
        text: `用户规则 ${String(index)}。`,
        enabled: true,
        order: index,
      }))
      await writeRules(home, `version: 1\nrules:\n${rules.map(rule =>
        `  - id: ${rule.id}\n    text: ${rule.text}\n    enabled: ${String(rule.enabled)}\n    order: ${String(rule.order)}`).join('\n')}\n`)
      const withUser = await callRegistered({ files: [page] }, home)
      expect(withUser.isError).toBe(false)
      const userValue = withUser.value as LintToolValue
      expect(userValue.writingRules.status).toBe('ok')
      expect(userValue.writingRules.residentCount).toBe(20)
      expect(userValue.writingRules.onDemand.map(rule => rule.id)).toEqual(['rule-20', 'rule-21'])
      expect(userValue.promptOnly).toEqual(expected)
      expect(renderedPromptOnlyLines(withUser.text)).toEqual(expected.map(rule => `  - ${rule}`))
      for (const rule of expected) expect(userValue.writingRules.onDemand.some(item => item.text === rule)).toBe(false)

      await writeRules(home, 'rules: nope\n')
      const corrupt = await callRegistered({ files: [page] }, home)
      expect(corrupt.isError).toBe(false)
      const corruptValue = corrupt.value as LintToolValue
      expect(corruptValue.writingRules.status).toBe('unavailable')
      expect(corruptValue.writingRules.error).toContain('WRITING_RULES.yaml exists but could not be read')
      expect(corrupt.text).toContain('writing_rules unavailable:')
      expect(corruptValue.promptOnly).toEqual(expected)
      expect(renderedPromptOnlyLines(corrupt.text)).toEqual(expected.map(rule => `  - ${rule}`))
      expect(corruptValue.totalErrors).toBe(0)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('uses the prompt_only section of a custom rules file, or reports none when that section is absent', async () => {
    const home = await mkdtemp(join(tmpdir(), 'writing-lint-home-'))
    try {
      const page = await file('这里用了口径。\n', 'custom.md')
      const customTexts = ['自定义判断规则甲', 'Custom rule beta: keep verbatim']
      const withSection = await customRules(`prompt_only:\n${customTexts.map(text => `  - "${text}"`).join('\n')}`, 'with-prompt.yaml')
      const custom = await callRegistered({ files: [page], rules: withSection }, home)
      expect(custom.isError).toBe(false)
      const customValue = custom.value as LintToolValue
      expect(customValue.promptOnly).toEqual(customTexts)
      expect(customValue.totalErrors).toBeGreaterThan(0)
      expect(renderedPromptOnlyLines(custom.text)).toEqual(customTexts.map(rule => `  - ${rule}`))
      const bundled = await assetPromptOnly()
      for (const rule of bundled) expect(custom.text).not.toContain(rule)

      const withoutSection = await customRules('', 'without-prompt.yaml')
      const none = await callRegistered({ files: [page], rules: withoutSection }, home)
      expect(none.isError).toBe(false)
      const noneValue = none.value as LintToolValue
      expect(noneValue.promptOnly).toEqual([])
      expect(noneValue.totalErrors).toBe(customValue.totalErrors)
      expect(none.text).toContain('prompt_only: none in the active rules.yaml')
      expect(renderedPromptOnlyLines(none.text)).toEqual([])
      for (const rule of bundled) expect(none.text).not.toContain(rule)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('rejects an invalid prompt_only field explicitly instead of silently omitting rules', async () => {
    const home = await mkdtemp(join(tmpdir(), 'writing-lint-home-'))
    try {
      const page = await file(CLEAN, 'invalid.md')
      const scalar = await customRules('prompt_only: "not a list"', 'scalar.yaml')
      const scalarCall = await callRegistered({ files: [page], rules: scalar }, home)
      expect(scalarCall.isError).toBe(true)
      expect(scalarCall.text).toContain('prompt_only')
      expect(scalarCall.text).not.toContain('writing_rules unavailable')
      await expect(lintFiles({ files: [page], rules: scalar })).rejects.toThrow(/prompt_only/)

      const nonString = await customRules('prompt_only:\n  - 123', 'non-string.yaml')
      const nonStringCall = await callRegistered({ files: [page], rules: nonString }, home)
      expect(nonStringCall.isError).toBe(true)
      expect(nonStringCall.text).toContain('prompt_only')
      expect(nonStringCall.text).not.toContain('writing_rules unavailable')

      const broken = await file('rules: [unclosed', 'broken.yaml')
      const brokenCall = await callRegistered({ files: [page], rules: broken }, home)
      expect(brokenCall.isError).toBe(true)
      expect(brokenCall.text).toContain('writing_lint: checker failed')
      expect(brokenCall.text).not.toContain('writing_rules unavailable')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('reads its prompt_only expectation from the asset so edits to rules.yaml take effect without test copies', async () => {
    const expected = await assetPromptOnly()
    const page = await file(CLEAN, 'drift.md')
    const invocation = await callRegistered({ files: [page] })
    expect(invocation.isError).toBe(false)
    const value = invocation.value as LintToolValue
    expect(value.promptOnly).toEqual(expected)
    expect(renderedPromptOnlyLines(invocation.text)).toEqual(expected.map(rule => `  - ${rule}`))

    const added = await customRules(`prompt_only:\n  - "${expected[0]}"\n  - "未来新增的判断规则"`, 'drift.yaml')
    const custom = await callRegistered({ files: [page], rules: added })
    expect(custom.isError).toBe(false)
    expect((custom.value as LintToolValue).promptOnly).toEqual([expected[0] as string, '未来新增的判断规则'])
    expect(renderedPromptOnlyLines(custom.text)).toEqual([`  - ${expected[0] as string}`, '  - 未来新增的判断规则'])
  })
})
