/**
 * Feature service tests: the two layers, the read API, the fail-loud config,
 * and the per-call resolution that lets a settings replay reach consumers.
 */
import { afterEach, expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import FeatureService, { featureEnabled } from '../src/api.ts'
import { FEATURES, FEATURE_NAMES, resolveEnabled, resolveLayer } from '../src/feature.ts'

let ctx: Context

afterEach(async () => {
  await ctx?.fiber.dispose()
})

test('every defined feature defaults to disabled', async () => {
  ctx = new Context()
  await ctx.plugin(FeatureService, {})
  const service = ctx.get('feature')!
  for (const name of FEATURE_NAMES) {
    expect(service.isDisabled(name)).toBe(true)
    expect(service.isEnabled(name)).toBe(false)
  }
  expect(service.softToolPolicy.isDisabled()).toBe(true)
  expect(service.agentInstructions.isEnabled()).toBe(false)
})

test('the runtime layer enables a built feature, and isDisabled is its inverse', async () => {
  ctx = new Context()
  await ctx.plugin(FeatureService, { softToolPolicy: true })
  const service = ctx.get('feature')!
  expect(service.softToolPolicy.isEnabled()).toBe(true)
  expect(service.softToolPolicy.isDisabled()).toBe(false)
  expect(service.isEnabled('softToolPolicy')).toBe(true)
  expect(service.isDisabled('softToolPolicy')).toBe(false)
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

test('the helper reads disabled while no feature entry is composed', async () => {
  ctx = new Context()
  expect(featureEnabled(ctx, 'softToolPolicy')).toBe(false)
})

test('a consumer resolving the service per call sees the replayed entry', async () => {
  ctx = new Context()
  const fiber = await ctx.plugin(FeatureService, { softToolPolicy: true })
  expect(featureEnabled(ctx, 'softToolPolicy')).toBe(true)
  // Settings replay of the feature entry replaces the service; the call-site
  // read picks up the new instance without restarting the consumer.
  await fiber.dispose()
  expect(featureEnabled(ctx, 'softToolPolicy')).toBe(false)
  await ctx.plugin(FeatureService, {})
  expect(featureEnabled(ctx, 'softToolPolicy')).toBe(false)
})
