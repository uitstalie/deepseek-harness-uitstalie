import { describe, expect, it } from 'vitest'
import { shellResultMeta } from '../src/index.ts'

describe('shellResultMeta', () => {
  it('reads the output body and exit code a settled result recorded', () => {
    expect(shellResultMeta({ output: 'hi\n', exitCode: 0 })).toEqual({ output: 'hi\n', exitCode: 0 })
    expect(shellResultMeta({ output: 'hi\n', exitCode: null })).toEqual({ output: 'hi\n', exitCode: null })
  })

  it('reads a signal kill and rejects a payload that records both endings', () => {
    expect(shellResultMeta({ output: '', signal: 'SIGTERM' })).toEqual({ output: '', signal: 'SIGTERM' })
    expect(shellResultMeta({ output: '', signal: 'SIGTERM', exitCode: 1 })).toBeUndefined()
  })

  it('rejects metadata without a recorded output body', () => {
    expect(shellResultMeta(undefined)).toBeUndefined()
    expect(shellResultMeta(null)).toBeUndefined()
    expect(shellResultMeta('text')).toBeUndefined()
    expect(shellResultMeta(['text'])).toBeUndefined()
    expect(shellResultMeta({ exitCode: 0 })).toBeUndefined()
    expect(shellResultMeta({ output: 42 })).toBeUndefined()
  })

  it('rejects a status that is neither an integer exit code nor a signal', () => {
    expect(shellResultMeta({ output: 'hi', exitCode: 1.5 })).toBeUndefined()
    expect(shellResultMeta({ output: 'hi', signal: 9 })).toBeUndefined()
    expect(shellResultMeta({ output: 'hi' })).toBeUndefined()
  })
})
