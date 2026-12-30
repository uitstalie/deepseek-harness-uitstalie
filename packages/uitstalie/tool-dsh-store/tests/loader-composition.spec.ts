/**
 * Real Loader composition: a test-only `cordis.yml` boots the store row, and
 * the production Agent created by that composition gets the store root and can
 * write through the registered domain tool.
 */
import { afterEach, expect, test } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { type Agent } from '@deepseek-ai/dsh-agent'
import * as AgentPlugin from '@deepseek-ai/dsh-agent'
import * as DafeiyuPlugin from '@deepseek-ai/dsh-dafeiyu'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import * as LlmPlugin from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as SessionPlugin from '@deepseek-ai/dsh-session'
import * as SessionProjectionPlugin from '@deepseek-ai/dsh-session-projection'
import * as SessionStorePlugin from '@deepseek-ai/dsh-session-store'
import * as SessionDataPlugin from '@deepseek-ai/dsh-session-data-persisted'
import * as SystemPromptPlugin from '@deepseek-ai/dsh-system-prompt'
import * as ToolsPlugin from '@deepseek-ai/dsh-tools'
import * as ToolExecutorNativePlugin from '@deepseek-ai/dsh-tool-registry-native'
import * as AgentLoopPlugin from '@deepseek-ai/dsh-agent-loop'
import * as FsLocalPlugin from '@deepseek-ai/dsh-fs-local'
import * as StorePlugin from '../src/index.ts'
import * as StoreAtomPlugin from '@deepseek-ai/dsh-store-atom'

let context: Context | undefined
let root: string | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

/** Boot the fixture composition through the real Loader. */
async function boot(project: string): Promise<Context> {
  const fixture = await readFile(new URL('./fixtures/loader-composition/cordis.yml', import.meta.url), 'utf8')
  const configPath = join(project, 'cordis.yml')
  await mkdir(join(project, '.git'), { recursive: true })
  await writeFile(configPath, fixture.replace('{{project}}', project.replaceAll('\\', '/')))
  const ctx = new Context()
  context = ctx
  ctx.baseUrl = pathToFileURL(project).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-llm', LlmPlugin],
    ['@deepseek-ai/dsh-session', SessionPlugin],
    ['@deepseek-ai/dsh-session-store', SessionStorePlugin],
    ['@deepseek-ai/dsh-session-data-persisted', SessionDataPlugin],
    ['@deepseek-ai/dsh-session-projection', SessionProjectionPlugin],
    ['@deepseek-ai/dsh-system-prompt', SystemPromptPlugin],
    ['@deepseek-ai/dsh-tools', ToolsPlugin],
    ['@deepseek-ai/dsh-tool-registry-native', ToolExecutorNativePlugin],
    ['@deepseek-ai/dsh-fs-local', FsLocalPlugin],
    ['@deepseek-ai/dsh-agent', AgentPlugin],
    ['@deepseek-ai/dsh-agent-loop', AgentLoopPlugin],
    ['@deepseek-ai/dsh-dafeiyu', DafeiyuPlugin],
    ['@deepseek-ai/dsh-store-atom', StoreAtomPlugin],
    ['@deepseek-ai/dsh-tool-dsh-store', StorePlugin],
  ])
  const internal: ModuleLoaderV2 = {
    version: 'v2',
    loadCache: new Map(),
    import: (specifier: string) => {
      if (!modules.has(specifier)) throw new Error('Unexpected Loader import: ' + specifier)
      return Promise.resolve(modules.get(specifier))
    },
    register(): never { throw new Error('unexpected module hook registration') },
    getOrCreateModuleJob(): never { throw new Error('unexpected module job creation') },
    resolveSync(): never { throw new Error('unexpected synchronous module resolution') },
    load(): never { throw new Error('unexpected module load') },
  }
  ctx.loader.internal = internal
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  return ctx
}

/** Text blocks of one tool result. */
function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

test('the composed row wires the domain capabilities and creates the root on first write', async () => {
  root = await mkdtemp(join(tmpdir(), 'store-loader-'))
  const project = root
  const ctx = await boot(project)
  const agent: Agent = (await ctx.agents.create({ sessionId: SessionId('store-loader-1'), agentOptions: {}, meta: { cwd: project } })).agent

  expect(ctx.tools.schemas(agent).map(entry => entry.name).sort()).toEqual(['manage_rules', 'manage_skills', 'workspace_index'])
  expect(ctx.tools.get('tool-dsh-store', agent)).toBeUndefined()
  await expect(stat(join(project, '.dsh'))).rejects.toThrow()

  const batch = await ctx.tools.execute({
    signal: new AbortController().signal,
    calls: [{
      type: 'tool-call',
      id: ToolCallId('store-loader-call-1'),
      name: 'manage_rules',
      arguments: JSON.stringify({ action: 'write', path: 'rules/api.md', text: 'Document public APIs.', expect: 'create' }),
    }],
    agent,
  })
  const created = batch.results[0]?.result
  if (created === undefined) throw new Error('the store tool settled no result')
  expect(created.isError).toBe(false)
  expect(text(created)).toBe('Created file .dsh/rules/api.md.')
  expect(await readFile(join(project, '.dsh', 'rules', 'api.md'), 'utf8')).toBe('Document public APIs.')
})
