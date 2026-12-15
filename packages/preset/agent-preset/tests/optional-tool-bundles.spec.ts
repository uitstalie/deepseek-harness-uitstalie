import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import type { Plugin } from '@deepseek-ai/cordis'
import * as ToolSessionQuery from '@deepseek-ai/dsh-tool-session-query'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
// BEGIN uitstalie-deepseek-flash, 2026/12/05, P27, bundle patch 现在带 !!js 索引路径，读取结构时需要接受该标签
import { DEFAULT_SCHEMA, Type, load } from 'js-yaml'
// END uitstalie-deepseek-flash
import { afterEach, describe, expect, it } from 'vitest'
import { OPTIONAL_TOOL_BUNDLES } from '../src/tool-face.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'

/** The optional bundle's patch, located from this package's test directory. */
const BUNDLE_PATCHES: Readonly<Record<string, URL>> = {
  '@deepseek-ai/dsh-experimental-session-search':
    new URL('../../../experimental/session-search/cordis.patch.yml', import.meta.url),
}

/**
 * Plugins the patch rows resolve to. A row the bundle adds without an entry
 * here fails the test instead of comparing against a stale expectation.
 */
const TOOL_PLUGINS: Readonly<Record<string, Plugin>> = {
  '@deepseek-ai/dsh-tool-session-query': ToolSessionQuery,
}

interface PatchRow {
  readonly name?: string
  readonly config?: unknown
}

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

/** Every row in the patch, descending into `cordis:group` child-row lists. */
function rowsOf(values: readonly unknown[]): PatchRow[] {
  return values.flatMap((value) => {
    const row = value as PatchRow
    return [row, ...(Array.isArray(row.config) ? rowsOf(row.config) : [])]
  })
}

/** A patch file's `!!js` expression, which the Loader evaluates; this test reads structure only. */
const JsExpression = new Type('tag:yaml.org,2002:js', {
  kind: 'scalar',
  construct: (data: string) => ({ js: data }),
})

/** Tool-providing plugin names the bundle's patch inserts. */
function toolPluginNames(url: URL): string[] {
  const patches = load(readFileSync(fileURLToPath(url), 'utf8'), { schema: DEFAULT_SCHEMA.extend([JsExpression]) }) as { insert?: readonly PatchRow[] }[]
  return rowsOf(patches.flatMap(patch => patch.insert ?? []))
    .map(row => row.name)
    .filter((name): name is string => typeof name === 'string' && name.startsWith('@deepseek-ai/dsh-tool-'))
}

describe('OPTIONAL_TOOL_BUNDLES', () => {
  it('matches the tools each optional bundle actually registers', async () => {
    for (const entry of OPTIONAL_TOOL_BUNDLES) {
      const patch = BUNDLE_PATCHES[entry.bundle]
      expect(patch, `no patch mapped for ${entry.bundle}`).toBeDefined()
      const plugins = toolPluginNames(patch!)
      expect(plugins.length, `${entry.bundle} inserts no tool plugin`).toBeGreaterThan(0)

      const ctx = new Context()
      contexts.push(ctx)
      await ctx.plugin(PersistedSessionDataService)
      await ctx.plugin(SessionProjectionRegistry)
      await ctx.plugin(SystemPrompt, {})
      await ctx.plugin(ToolRuntime)
      await ctx.plugin(NativeToolRegistry)
      ctx.provide('sessionQuery', {} as never)
      ctx.provide('agents', {} as never)
      for (const name of plugins) {
        const plugin = TOOL_PLUGINS[name]
        if (plugin === undefined) throw new Error(`no plugin mapped for ${name}`)
        await ctx.plugin(plugin)
      }

      expect(ctx.tools.getAll().map(tool => tool.name).sort(), entry.bundle).toEqual([...entry.tools].sort())
    }
  })
})
