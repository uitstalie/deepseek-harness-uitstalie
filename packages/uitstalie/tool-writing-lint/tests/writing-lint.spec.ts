import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { strToU8, zipSync } from 'fflate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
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

  it('explains acronyms in parentheses and keeps the two prompt-only writing rules', async () => {
    const explained = await file('内部简称 JBA（分析器）在本页说明结果。\n', 'explained.md')
    const report = await lintFiles({ files: [explained] })
    expect(report.results[0]?.hits.some(hit => hit.check === 'shorthand.abbrev')).toBe(false)
    const rules = await readFile(DEFAULT_RULES_PATH, 'utf8')
    expect(rules).toContain('先写英文成稿再翻译成目标语言，只把译文交给用户')
    expect(rules).toContain('代号第一次出现必须用一句普通话解释')
  })
})
