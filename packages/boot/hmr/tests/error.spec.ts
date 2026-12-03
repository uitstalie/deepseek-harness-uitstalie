/** Diagnostics preserve compiler locations and unknown loader failures. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import { handleError, replacementFailure } from '../src/error.ts'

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
