import { describe, expect, it } from 'vitest'
import { resolveOxlintInvocation, runFixThenReport } from './run-oxlint.ts'

describe('Oxlint invocation', () => {
  it('keeps Oxlint\'s own worker default in CI', () => {
    expect(resolveOxlintInvocation(['.'], { CI: 'true', PATH: '/bin' }, 256)).toEqual({
      args: ['.', '--format=default'],
      env: { CI: 'true', PATH: '/bin' },
    })
  })

  it('bounds local invocations by the local worker budget', () => {
    expect(resolveOxlintInvocation(['.'], { PATH: '/bin' }, 256)).toEqual({
      args: ['.', '--threads=12'],
      env: { PATH: '/bin', GOMAXPROCS: '12' },
    })
    expect(resolveOxlintInvocation(['.'], {}, 4).args).toEqual(['.', '--threads=4'])
  })

  it('passes a caller\'s own worker bound through without the environment setting', () => {
    expect(resolveOxlintInvocation(['.', '--threads=2'], { PATH: '/bin' }, 256)).toEqual({
      args: ['.', '--threads=2'],
      env: { PATH: '/bin' },
    })
  })

  it('bounds both worker pools from one setting', () => {
    expect(resolveOxlintInvocation(['.', '--fix'], { DSH_OXLINT_THREADS: '4', GOMAXPROCS: '12' })).toEqual({
      args: ['.', '--fix', '--threads=4'],
      env: { DSH_OXLINT_THREADS: '4', GOMAXPROCS: '4' },
    })
  })

  it('uses location-preserving diagnostics in CI', () => {
    expect(resolveOxlintInvocation(['.'], { CI: 'true', DSH_OXLINT_THREADS: '4' })).toEqual({
      args: ['.', '--format=default', '--threads=4'],
      env: { CI: 'true', DSH_OXLINT_THREADS: '4', GOMAXPROCS: '4' },
    })
  })

  it('preserves an explicitly selected CI formatter', () => {
    expect(resolveOxlintInvocation(['.', '--format', 'github'], { CI: 'true' }).args)
      .toEqual(['.', '--format', 'github'])
  })

  it.each(['0', '-1', '1.5', 'auto'])('rejects invalid worker bound %s', (value) => {
    expect(() => resolveOxlintInvocation(['.'], { DSH_OXLINT_THREADS: value }))
      .toThrow('DSH_OXLINT_THREADS must be a positive integer')
  })

  it('rejects a competing direct worker bound', () => {
    expect(() => resolveOxlintInvocation(['.', '--threads=2'], { DSH_OXLINT_THREADS: '4' }))
      .toThrow('use DSH_OXLINT_THREADS instead')
  })
})

describe('Oxlint fix order', () => {
  it('applies the bounded fix passes, then reports the fixed tree without another rewrite', () => {
    const calls: { args: readonly string[]; stdio: string }[] = []
    const statuses = [1, 0, 0]
    let call = 0
    const result = runFixThenReport(
      { args: ['.', '--fix', '--threads=4'], env: { PATH: '/bin' } },
      (args, _env, stdio) => {
        calls.push({ args, stdio })
        return { signal: null, status: statuses[call++] ?? 0 }
      },
    )

    expect(calls).toEqual([
      { args: ['.', '--fix', '--threads=4'], stdio: 'pipe' },
      { args: ['.', '--fix', '--threads=4'], stdio: 'pipe' },
      { args: ['.', '--threads=4'], stdio: 'inherit' },
    ])
    expect(result).toEqual({ signal: null, status: 0 })
  })

  it('keeps the report exit code when the fix pass already succeeded', () => {
    const statuses = [0, 1]
    let call = 0
    const result = runFixThenReport(
      { args: ['.', '--fix-suggestions'], env: {} },
      (_args, _env, _stdio) => ({ signal: null, status: statuses[call++] ?? 0 }),
    )

    expect(result).toEqual({ signal: null, status: 1 })
  })

  it('reports a non-fix invocation once, with standard output', () => {
    const calls: string[] = []
    const result = runFixThenReport(
      { args: ['.'], env: {} },
      (_args, _env, stdio) => {
        calls.push(stdio)
        return { signal: null, status: 0 }
      },
    )

    expect(calls).toEqual(['inherit'])
    expect(result).toEqual({ signal: null, status: 0 })
  })

  it('does not report after a fix pass that was killed', () => {
    const calls: string[] = []
    const result = runFixThenReport(
      { args: ['.', '--fix'], env: {} },
      (_args, _env, stdio) => {
        calls.push(stdio)
        return { signal: 'SIGINT', status: null }
      },
    )

    expect(calls).toEqual(['pipe'])
    expect(result).toEqual({ signal: 'SIGINT', status: null })
  })
})
