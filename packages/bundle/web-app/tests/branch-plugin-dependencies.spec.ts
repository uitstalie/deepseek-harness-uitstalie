import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

/**
 * First-party capability packages that moved into installable bundles are no longer inserted by
 * the branch Web composition or declared as web-app dependencies. Each travels inside its
 * bundle's tarball, so the packaged runtime tree ships its code outside the web-app closure and
 * the capability activates once without a duplicate row or settings entry.
 */
const BUNDLED_CAPABILITIES = [
  '@deepseek-ai/dsh-memory',
  '@deepseek-ai/dsh-client-ui-memory',
  '@deepseek-ai/dsh-persona-card',
  '@deepseek-ai/dsh-personality',
  '@deepseek-ai/dsh-client-ui-personality',
] as const

it('keeps moved branch capability packages out of the web-app manifest and uitstalie composition patch', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    dependencies: Readonly<Record<string, string>>
  }
  const patch = readFileSync(new URL('../cordis.patch.uitstalie.yml', import.meta.url), 'utf8')
  for (const name of BUNDLED_CAPABILITIES) {
    expect(manifest.dependencies[name]).toBeUndefined()
    expect(patch).not.toContain(name)
  }
  expect(patch).not.toContain('id: memory')
  expect(patch).not.toContain('id: ui-memory')
  expect(patch).not.toContain('id: persona-card')
  expect(patch).not.toContain('id: personality')
  expect(patch).not.toContain('id: ui-personality')
})
