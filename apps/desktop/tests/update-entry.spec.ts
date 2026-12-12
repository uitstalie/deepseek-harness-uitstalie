import { describe, expect, it } from 'vitest'
import { hasPackagedUpdateSource, updateEntryVisible, updateSourceArgument, updateSourceFromArguments } from '../src/update-entry.ts'

describe('desktop update entry', () => {
  it('hides the Linux entry without a packaged feed and keeps other platforms unchanged', () => {
    expect(updateEntryVisible('linux', false)).toBe(false)
    expect(updateEntryVisible('linux', true)).toBe(true)
    expect(updateEntryVisible('win32', false)).toBe(true)
    expect(updateEntryVisible('darwin', false)).toBe(true)
  })

  it('detects the packaged feed file', () => {
    // The feed path is joined for the host, so its separator follows the platform.
    expect(hasPackagedUpdateSource('/missing', path => /[/\\]app-update\.yml$/u.test(path))).toBe(true)
    expect(hasPackagedUpdateSource('/missing', () => false)).toBe(false)
  })

  it('round-trips the preload availability argument', () => {
    expect(updateSourceFromArguments([updateSourceArgument(true)])).toBe(true)
    expect(updateSourceFromArguments([updateSourceArgument(false)])).toBe(false)
    expect(updateSourceFromArguments([])).toBe(false)
  })
})
