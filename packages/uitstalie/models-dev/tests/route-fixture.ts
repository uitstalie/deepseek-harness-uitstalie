/** Real profile patches, SettingsForms, and LocalCredentialProvider for route service tests. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import Settings from '@deepseek-ai/dsh-settings'
import { LocalCredentialProvider } from '@deepseek-ai/dsh-credentials-local'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import * as LlmPiAi from '@deepseek-ai/dsh-llm-pi-ai'

/** Minimal llm-pi-ai-shaped namespace for service tests that do not send HTTP requests. */
const RouteProbe = {
  Config: z.object({ providers: z.dict(z.any()).default({}).volatile() }),
  apply: () => {},
}

export interface RouteFixtureOptions {
  /** Initial providers value stored in the llm-pi-ai user section. */
  initialProviders?: Record<string, unknown>
  /** Use the real llm-pi-ai adapter and LLM runtime instead of the route namespace probe. */
  realAdapter?: boolean
  /** Initial credentials document text. */
  credentials?: string
}

/**
 * Boot a real profile with ConfigEditor, SettingsForms, LocalCredentialProvider,
 * and an llm-pi-ai namespace (probe or real adapter) over a temporary home.
 */
export async function routeFixture(options: RouteFixtureOptions = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-models-route-')))
  const dir = join(home, 'profiles', 'test')
  onTestFinished(() => { rmSync(home, { recursive: true, force: true }) })
  const credentialsPath = join(home, '.credentials.yaml')
  if (options.credentials !== undefined) writeFileSync(credentialsPath, options.credentials, { mode: 0o600 })
  initProfile(dir, ['test-bundle'])
  const bundle = join(dir, 'node_modules', 'test-bundle')
  mkdirSync(bundle, { recursive: true })
  writeFileSync(join(home, 'package.json'), '{"name":"test-installation"}\n')
  writeFileSync(join(bundle, 'package.json'), JSON.stringify({ name: 'test-bundle', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
  const rows: unknown[] = [
    { id: 'config-editor', name: 'cordis:editor' },
    { id: 'settings', name: 'cordis:settings' },
    { id: 'credentials', name: 'cordis:credentials-local', config: { path: credentialsPath, watch: false } },
  ]
  if (options.realAdapter === true) {
    rows.push(
      { id: 'llm', name: 'cordis:llm' },
      { id: 'llm-pi-ai', name: 'cordis:pi-ai', config: options.initialProviders === undefined ? {} : { providers: options.initialProviders } },
    )
  } else {
    rows.push({
      id: 'llm-pi-ai',
      name: 'cordis:route-probe',
      config: options.initialProviders === undefined ? {} : { providers: options.initialProviders },
    })
  }
  writeFileSync(join(bundle, 'cordis.patch.yml'), JSON.stringify([{ insert: rows }]))
  writeFileSync(join(dir, 'cordis.yml'), '[]\n')
  const profile: ProfileContext = {
    name: 'test', startedBundles: ['test-bundle'], dir, patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), cwd: home, home,
    overlayPaths: [], telemetryDisabledEnv: undefined,
  }
  const ctx: Context = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', profile), (ctx) => {
    ctx.provide('profileContext', profile)
    ctx.provide('appReady', { onReady: (listener: () => void) => { listener(); return () => {} } })
    Object.assign(ctx.loader.builtins, {
      editor: ConfigEditor,
      settings: Settings,
      'credentials-local': LocalCredentialProvider,
      'route-probe': RouteProbe,
      llm: LlmRuntime,
      'pi-ai': LlmPiAi,
    })
  })
  onTestFinished(async () => { await ctx.fiber.dispose() })
  return { ctx, home, dir, profile, credentialsPath }
}
