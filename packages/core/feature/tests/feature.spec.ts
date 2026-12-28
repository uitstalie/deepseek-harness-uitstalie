/**
 * Feature service tests: the two layers, the read API, the fail-loud config,
 * and the per-call resolution that lets a settings replay reach consumers.
 */
import { afterEach, expect, test } from 'vitest'
import { FEATURE_SERVICE } from '@deepseek-ai/dsh-feature/constant'
import { Context } from '@deepseek-ai/cordis'
import FeatureService from '../src/api.ts'
import { FEATURES, FEATURE_NAMES, resolveEnabled, resolveLayer, type FeatureName } from '../src/feature.ts'

let ctx: Context
/** The consumer-side read: resolve the service per call; absent means the feature entry is not composed. */
const featureEnabled = (context: Context, name: FeatureName): boolean =>
  context.get(FEATURE_SERVICE)?.isEnabled(name) ?? false

afterEach(async () => {
  await ctx?.fiber.dispose()
})

test('every defined feature defaults to enabled', async () => {
  ctx = new Context()
  await ctx.plugin(FeatureService, {})
  const service = ctx.get(FEATURE_SERVICE)!
  for (const name of FEATURE_NAMES) {
    expect(FEATURES[name].runtimeDefault).toBe(true)
    expect(service.isEnabled(name)).toBe(true)
    expect(service.isDisabled(name)).toBe(false)
  }
  expect(service.softToolPolicy.isEnabled()).toBe(true)
  expect(service.agentInstructions.isEnabled()).toBe(true)
  expect(service.toolPairRepair.isEnabled()).toBe(true)
  expect(service.compactionUnload.isEnabled()).toBe(true)
  expect(service.compactionWholeTurnUnload.isEnabled()).toBe(true)
  expect(service.signalDiscipline.isEnabled()).toBe(true)
  expect(service.workspaceRole.isEnabled()).toBe(true)
  expect(service.subagentPresetDefault.isEnabled()).toBe(true)
  expect(service.headlessPolicy.isEnabled()).toBe(true)
  expect(service.alwaysVisibleTools.isEnabled()).toBe(true)
  expect(service.workspaceDecisionSeam.isEnabled()).toBe(true)
  expect(service.workspaceDispatchRelations.isEnabled()).toBe(true)
  expect(service.workspaceStorageMirror.isEnabled()).toBe(true)
  expect(service.providerDeveloperInstructions.isEnabled()).toBe(true)
  expect(service.systemReminderFence.isEnabled()).toBe(true)
})

test('an explicit false turns a single feature off, and isDisabled is its inverse', async () => {
  ctx = new Context()
  await ctx.plugin(FeatureService, { softToolPolicy: false })
  const service = ctx.get(FEATURE_SERVICE)!
  expect(service.softToolPolicy.isEnabled()).toBe(false)
  expect(service.softToolPolicy.isDisabled()).toBe(true)
  expect(service.isEnabled('softToolPolicy')).toBe(false)
  expect(service.isDisabled('softToolPolicy')).toBe(true)
  expect(service.agentInstructions.isEnabled()).toBe(true)
})

test('turning every switch off leaves all of them disabled', async () => {
  ctx = new Context()
  const allOff = Object.fromEntries(FEATURE_NAMES.map(name => [name, false]))
  await ctx.plugin(FeatureService, allOff)
  const service = ctx.get(FEATURE_SERVICE)!
  for (const name of FEATURE_NAMES) expect(service.isDisabled(name)).toBe(true)
})

test('the build-time layer wins over the runtime layer', () => {
  const definition = { built: false, runtimeDefault: false, settingsKey: 'feature.x', summary: 'x' }
  expect(resolveLayer(definition, true)).toBe(false)
  expect(resolveLayer({ ...definition, built: true }, true)).toBe(true)
  for (const name of FEATURE_NAMES) expect(FEATURES[name].built).toBe(true)
  expect(resolveEnabled('softToolPolicy', true)).toBe(true)
  expect(resolveEnabled('softToolPolicy', false)).toBe(false)
})

test('a non-boolean runtime value is rejected at load', async () => {
  ctx = new Context()
  await expect(ctx.plugin(FeatureService, { softToolPolicy: 'yes' } as never)).rejects.toThrow()
})

test('an unknown feature switch is rejected at load with the available names', async () => {
  ctx = new Context()
  const unknown = { sessionIndexStatus: true }
  await expect(ctx.plugin(FeatureService, unknown))
    .rejects.toThrow(`feature: unknown switch sessionIndexStatus; available switches: ${FEATURE_NAMES.join(', ')}`)
})

test('the helper reads disabled while no feature entry is composed', async () => {
  ctx = new Context()
  expect(featureEnabled(ctx, 'softToolPolicy')).toBe(false)
})

test('compactionWholeTurnUnload declares its required features and settings keys', () => {
  expect(FEATURES.compactionWholeTurnUnload.requires).toEqual(['compactionUnload', 'workspaceDecisionSeam'])
  expect(FEATURES.compactionWholeTurnUnload.settingsKey).toBe('feature.compactionWholeTurnUnload')
})

test('an enabled feature whose required feature is disabled is rejected with the settings keys and fix', async () => {
  for (const [config, disabledKey] of [
    [{ compactionUnload: false }, 'feature.compactionUnload'],
    [{ workspaceDecisionSeam: false }, 'feature.workspaceDecisionSeam'],
  ] as const) {
    ctx = new Context()
    await expect(ctx.plugin(FeatureService, config)).rejects.toThrow(
      new RegExp(`feature\\.compactionWholeTurnUnload is enabled but requires .*${disabledKey.replaceAll('.', '\\.')}.*disable feature\\.compactionWholeTurnUnload`),
    )
  }
})

test('valid three-switch combinations load with the expected whole-turn value', async () => {
  for (const [config, enabled] of [
    [{}, true],
    [{ compactionWholeTurnUnload: false }, false],
    [{ compactionWholeTurnUnload: false, workspaceDecisionSeam: false }, false],
    [{ compactionWholeTurnUnload: false, compactionUnload: false, workspaceDecisionSeam: false }, false],
  ] as const) {
    ctx = new Context()
    await ctx.plugin(FeatureService, config)
    expect(ctx.get(FEATURE_SERVICE)!.isEnabled('compactionWholeTurnUnload')).toBe(enabled)
    await ctx.fiber.dispose()
  }
})

test('a consumer resolving the service per call sees the replayed entry', async () => {
  ctx = new Context()
  const fiber = await ctx.plugin(FeatureService, {})
  expect(featureEnabled(ctx, 'softToolPolicy')).toBe(true)
  // Settings replay of the feature entry replaces the service; the call-site
  // read picks up the new instance without restarting the consumer.
  await fiber.dispose()
  expect(featureEnabled(ctx, 'softToolPolicy')).toBe(false)
  await ctx.plugin(FeatureService, { softToolPolicy: false })
  expect(featureEnabled(ctx, 'softToolPolicy')).toBe(false)
})
