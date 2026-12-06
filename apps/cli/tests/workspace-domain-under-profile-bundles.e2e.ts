/**
 * The workspace service chain mounts under the shipped profile bundles.
 *
 * The route that serves the workspace domain is published by its own plugin
 * (`@deepseek-ai/dsh-workspace-tools/startup`) precisely because the toolset
 * injects `workspaceRegistry`: publishing it from the toolset closes a cycle
 * (registry -> storage domain -> route -> toolset -> registry) and leaves
 * `workspaceController` unavailable, which fails every workspace operation at
 * the gateway. This case boots the shipped Web bundle list through the real
 * Loader and asserts the chain is mounted, so a routing change cannot ship
 * behind green unit tests again.
 *
 * Driver-only e2e; run with
 * `pnpm exec vitest run --config vitest.e2e.config.ts apps/cli/tests/workspace-domain-under-profile-bundles.e2e.ts`.
 */
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { ProfileContext } from '@deepseek-ai/dsh-app-boot'
import { LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const installAnchor = join(root, 'apps/cli/package.json')

/** Only the external model is scripted; every tool and preset row is shipped code. */
class ScriptedModel extends LlmAdapter {
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }

  override async * stream(_request: GenerateOptions): AsyncIterable<StreamChunk> {
    throw new Error('scripted model: no turn runs in this case')
  }
}

describe.skipIf(!existsSync(join(root, 'apps/cli/lib/bin.js')))('The workspace domain under the shipped profile bundles', { retry: 0 }, () => {
  let ctx: Context
  let temporary: string
  let workspace: string
  let originalEnvironment: Record<string, string | undefined> = {}

  beforeAll(async () => {
    temporary = await mkdtemp(join(tmpdir(), 'dsh-workspace-domain-bundles-'))
    workspace = join(temporary, 'workspace')
    await mkdir(workspace)
    const home = join(temporary, 'home')
    const values = {
      DSH_HOME: home, DSH_AGENTS_HOME: join(temporary, 'agents'), DSH_BUNDLED_SKILL_DIR: join(temporary, 'skills'),
      DSH_TELEMETRY_DISABLED: '1', TMUX: '', TMUX_PANE: '',
    }
    originalEnvironment = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]))
    Object.assign(process.env, values)
    const require = createRequire(import.meta.url)
    const app = require(join(root, 'packages/boot/app-boot/lib/index.js')) as typeof import('@deepseek-ai/dsh-app-boot')
    const cmdline = require(join(root, 'packages/boot/cmdline/lib/index.js')) as typeof import('@deepseek-ai/dsh-cmdline')
    const official = require(join(root, 'packages/util/official-bundles/lib/index.js')) as
      { PROFILE_TEMPLATES: Record<string, { bundles: readonly string[] }> }
    const directory = join(home, 'profiles', 'web')
    // The shipped default list, which selects the session-search bundle.
    app.initProfile(directory, official.PROFILE_TEMPLATES.web!.bundles)
    await writeFile(join(directory, 'cordis.yml'), '[]\n')
    await writeFile(join(directory, 'cordis.patch.yml'), JSON.stringify([
      { id: 'agent-default-model', config: { provider: 'preset-test', model: 'scripted' } },
    ]))
    const profile = app.loadProfileDirectory('preset-test', directory, installAnchor)
    const profileContext: ProfileContext = {
      name: 'web', dir: directory, patchPath: profile.patchPath, installAnchor, cwd: workspace, home,
      startedBundles: profile.layers.map(layer => layer.packageName), overlayPaths: [], telemetryDisabledEnv: '1',
    }
    const resolution = await app.createRuntimeResolution({ installAnchor, home, profile })
    const listeners = new Set<() => void>()
    let ready = false
    ctx = await app.boot('preset-test', join(directory, 'cordis.yml'), app.readProfilePatches('preset-test', profileContext), async (owner) => {
      owner.provide('profileContext', profileContext)
      owner.provide('appReady', { onReady: (listener) => {
        if (ready) { listener(); return () => {} }
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      } })
      await owner.plugin(app.PluginPackages, { resolution })
      cmdline.provideCmdline(owner, { args: ['--no-open', '--port', '0'], exit: (code) => { throw new Error(`Web command exited ${String(code)}`) } })
    })
    ready = true
    for (const listener of listeners) listener()
    listeners.clear()
    ctx.llm.registerAdapter(['preset-test'], new ScriptedModel())
  }, 120_000)

  afterAll(async () => {
    try {
      await ctx?.fiber.dispose()
    } finally {
      for (const [key, value] of Object.entries(originalEnvironment)) {
        if (value === undefined) Reflect.deleteProperty(process.env, key)
        else process.env[key] = value
      }
      if (temporary !== undefined) await rm(temporary, { recursive: true, force: true })
    }
  }, 60_000)

  it('mounts the storage domain, registry, and controller together', async () => {
    expect(ctx.get('storageDomain'), 'storage domain facility').toBeDefined()
    expect(ctx.get('workspaceRegistry'), 'workspace registry').toBeDefined()
    expect(ctx.get('workspaceController'), 'workspace controller behind the gateway').toBeDefined()
  }, 120_000)
})
