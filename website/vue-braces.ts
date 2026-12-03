/**
 * Guard that literal `{{ … }}` in projected Markdown reaches the rendered page.
 *
 * Vue compiles every page as a template, where `{{ … }}` is an interpolation.
 * The Markdown renderer keeps those fragments out of the compilation, and code
 * fences are marked `v-pre` by VitePress. This guard reads the built pages and
 * fails the site build when a published literal did not reach the HTML, which is
 * what an evaluated interpolation leaves behind as an empty string.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { DocsPage } from './docs.ts'

/** One extracted brace literal, as it has to appear in the built page. */
export interface VueBraceLiteral {
  /** Markdown route the literal was published on. */
  route: string
  /** Literal text including its braces. */
  text: string
}

/**
 * Markdown with fenced code blocks removed.
 *
 * VitePress marks fences `v-pre` itself, and syntax highlighting may split a
 * brace pair across spans, so the guard does not read them.
 */
function withoutFences(markdown: string): string {
  const kept: string[] = []
  let fence: string | undefined
  for (const line of markdown.split('\n')) {
    const match = /^\s*(`{3,}|~{3,})/.exec(line)
    const marker = match?.[1]
    if (fence === undefined) {
      if (marker !== undefined) {
        fence = marker
        continue
      }
      kept.push(line)
    } else if (marker !== undefined && marker[0] === fence[0] && marker.length >= fence.length) {
      fence = undefined
    }
  }
  return kept.join('\n')
}

/**
 * The `{{ … }}` literals one page publishes outside fenced code.
 *
 * Link destinations and reference definitions are dropped: their braces are
 * URL text, not page text, and a renderer may percent-encode them.
 *
 * @param markdown - Projected Markdown of one route.
 * @returns Literal strings that must reach the rendered HTML.
 */
export function literalVueBraces(markdown: string): string[] {
  const body = withoutFences(markdown)
    .replace(/\]\([^)\n]*\)/gu, ']()')
    .replace(/^\s{0,3}\[[^\]\n]+\]:.*$/gmu, '')
  return [...body.matchAll(/\{\{[^{}\n]*\}\}/gu)].map(match => match[0])
}

/**
 * Fail when a rendered page lost a brace literal it published.
 *
 * @param markdown - Projected Markdown that VitePress compiled.
 * @param html - Rendered page HTML.
 * @param route - Route named by the failure.
 * @throws When the HTML does not contain one of the page's literals.
 */
export function assertLiteralBracesSurvive(markdown: string, html: string, route: string): void {
  const missing = literalVueBraces(markdown).filter(literal => !html.includes(literal))
  if (missing.length > 0) {
    throw new Error(
      `website/build: ${route} renders ${missing.map(literal => JSON.stringify(literal)).join(', ')} as empty text; `
      + 'the page has to carry the literal braces, not a Vue interpolation.',
    )
  }
}

/**
 * Escape an index route's file into the path VitePress writes.
 *
 * @param route - Manifest route including its `.md` suffix.
 * @returns Output path relative to the site root.
 */
function outputPath(route: string): string {
  return route.replace(/\.md$/u, '.html')
}

/**
 * Verify every rendered page still carries the brace literals it published.
 *
 * Locale home pages are skipped: their source body is truncated to a
 * frontmatter redirect, so the body text is intentionally absent.
 *
 * @param siteRoot - VitePress site root holding the generated Markdown.
 * @param outDir - Built site directory.
 * @param pages - Publication manifest that defines the routes.
 * @throws When a page or its literal belongs in the output but is missing.
 */
export function assertRenderedVueBraces(siteRoot: string, outDir: string, pages: readonly DocsPage[]): void {
  for (const page of pages) {
    if (page.sidebar === null) continue
    const generated = resolve(siteRoot, '.generated', page.route)
    const rendered = resolve(outDir, outputPath(page.route))
    let html: string
    try {
      html = readFileSync(rendered, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(`website/build: route ${page.route} emitted no ${rendered}.`, { cause: error })
      }
      throw error
    }
    assertLiteralBracesSurvive(readFileSync(generated, 'utf8'), html, page.route)
  }
}
