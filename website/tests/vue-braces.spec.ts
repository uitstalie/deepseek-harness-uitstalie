/** Regression for literal `{{ … }}` text in the rendered documentation site. */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DocsPage } from '../docs.ts'
import { assertLiteralBracesSurvive, assertRenderedVueBraces, literalVueBraces } from '../vue-braces.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('literalVueBraces', () => {
  it('reads text and inline code but not fences, link targets, or reference definitions', () => {
    const markdown = [
      'Text {{ name }} and `{{ code }}`.',
      '[link](/guide/{{ target }})',
      '[ref]: /guide/{{ definition }}',
      '```ts',
      'const value = {{ fenced }}',
      '```',
      '',
    ].join('\n')

    expect(literalVueBraces(markdown)).toEqual(['{{ name }}', '{{ code }}'])
  })
})

describe('assertLiteralBracesSurvive', () => {
  it('accepts a page that carries every literal', () => {
    expect(() => {
      assertLiteralBracesSurvive('Use `{{name}}` here.', '<p>Use <code>{{name}}</code> here.</p>', 'guide/a.md')
    }).not.toThrow()
  })

  it('rejects a page whose interpolation valued the literal to an empty string', () => {
    expect(() => {
      assertLiteralBracesSurvive('Use `{{name}}` here.', '<p>Use <code></code> here.</p>', 'guide/a.md')
    }).toThrow('guide/a.md renders "{{name}}" as empty text')
  })
})

describe('assertRenderedVueBraces', () => {
  function project(markdown: string, html: string): { siteRoot: string; outDir: string } {
    const root = mkdtempSync(join(tmpdir(), 'dsh-vue-braces-'))
    roots.push(root)
    const siteRoot = join(root, 'website')
    const outDir = join(siteRoot, '.dist')
    mkdirSync(join(siteRoot, '.generated', 'guide'), { recursive: true })
    mkdirSync(join(outDir, 'guide'), { recursive: true })
    writeFileSync(join(siteRoot, '.generated', 'guide', 'a.md'), markdown)
    writeFileSync(join(outDir, 'guide', 'a.html'), html)
    return { siteRoot, outDir }
  }

  const pages: DocsPage[] = [{
    locale: 'root',
    contentLocale: 'en-US',
    source: 'docs/guide/a.md',
    route: 'guide/a.md',
    label: 'A',
    sidebar: 'zh-guide',
    section: 'Guide',
    order: 1,
  }]

  it('checks every routed page against its rendered output', () => {
    const { siteRoot, outDir } = project('Template `{{cwd}}` literal.', '<p>Template <code>{{cwd}}</code> literal.</p>')
    expect(() => {
      assertRenderedVueBraces(siteRoot, outDir, pages)
    }).not.toThrow()
  })

  it('fails the build when the rendered page lost the literal', () => {
    const { siteRoot, outDir } = project('Template `{{cwd}}` literal.', '<p>Template <code></code> literal.</p>')
    expect(() => {
      assertRenderedVueBraces(siteRoot, outDir, pages)
    }).toThrow('guide/a.md renders "{{cwd}}" as empty text')
  })
})
