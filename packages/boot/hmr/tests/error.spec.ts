/** Diagnostics preserve compiler locations and unknown loader failures. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import { disposalFailure, handleError, replacementFailure, stopReportingFailures } from '../src/error.ts'

it.each([null, 'failure', {}, { errors: null }, { errors: [null] }, { errors: [7] }, { errors: [{}] }, { errors: [{ text: 7 }] }])
('forwards an unrecognized error without dropping its diagnostic: %j', async (error) => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const warn = vi.spyOn(ctx.logger, 'warn')
  handleError(ctx, error)
  expect(warn).toHaveBeenCalledWith(error)
})

it('formats compiler source locations and reports unavailable source files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-hmr-diagnostics-'))
  const file = join(root, 'broken.ts')
  writeFileSync(file, 'const broken = ;\n')
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) })
  const warn = vi.spyOn(ctx.logger, 'warn')
  handleError(ctx, { errors: [
    { text: 'without location' },
    { text: 'unexpected token', location: { file, line: 1, column: 15 } },
    { text: 'source disappeared', location: { file: join(root, 'missing.ts'), line: 1, column: 1 } },
  ] })
  expect(warn).toHaveBeenCalledWith('without location')
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('unexpected token'))
  expect(warn).toHaveBeenCalledWith(expect.objectContaining({ code: 'ENOENT' }))
})

it('reports a failed rollback beside the failure that required it', () => {
  const replacement = new Error('new version refuses to start')
  const rollback = new Error('old version cannot restart')
  expect(replacementFailure(replacement, [])).toBe(replacement)

  const aggregate = replacementFailure(replacement, [rollback])
  expect(aggregate).toBeInstanceOf(AggregateError)
  expect((aggregate as AggregateError).message)
    .toBe('module replacement failed and the previous plugins could not be restored')
  expect((aggregate as AggregateError).errors).toEqual([replacement, rollback])
  expect((aggregate as AggregateError).cause).toBe(replacement)
})

it('resolves a stop whose fibers released everything', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  let released = false
  const plugin = ctx.plugin({
    name: 'clean',
    apply(c) { c.effect(() => () => { released = true }, 'clean effect') },
  })
  await plugin
  await stopReportingFailures(ctx, [plugin], () => plugin.dispose())
  expect(released).toBe(true)
})

it('fails the stop with the disposal error Cordis only logs', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const thrown = new Error('dispose-boom')
  const plugin = ctx.plugin({
    name: 'boom',
    apply(c) { c.effect(() => () => { throw thrown }, 'boom effect') },
  })
  await plugin

  const stopping = stopReportingFailures(ctx, [plugin], () => plugin.dispose())
  await expect(stopping).rejects.toThrow('the previous plugins could not be disposed')
  await expect(stopping).rejects.toMatchObject({ errors: [thrown] })
})

it('fails the stop with a disposal error reported by a fiber below it', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const thrown = new Error('nested-boom')
  const parent = ctx.plugin({
    name: 'parent',
    apply(c) {
      c.plugin({
        name: 'nested',
        apply(nested) { nested.effect(() => () => { throw thrown }, 'nested effect') },
      })
    },
  })
  await parent

  await expect(stopReportingFailures(ctx, [parent], () => parent.dispose()))
    .rejects.toMatchObject({ errors: [thrown] })
})

it('keeps a failed stop beside the failures its teardown reported', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const reported = new Error('dispose-boom')
  const stopped = new Error('stop-boom')
  const plugin = ctx.plugin({
    name: 'boom',
    apply(c) { c.effect(() => () => { throw reported }, 'boom effect') },
  })
  await plugin

  const stopping = stopReportingFailures(ctx, [plugin], async () => {
    await plugin.dispose()
    throw stopped
  })
  await expect(stopping).rejects.toMatchObject({ errors: [stopped, reported], cause: stopped })
})

it('names every reported failure in one aggregate', () => {
  const first = new Error('first')
  const second = new Error('second')
  const aggregate = disposalFailure([first, second])
  expect(aggregate.message).toBe('the previous plugins could not be disposed')
  expect(aggregate.errors).toEqual([first, second])
  expect(aggregate.cause).toBe(first)
})
