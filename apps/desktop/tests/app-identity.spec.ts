import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { desktopAppIdFromManifest, readDesktopAppIdFile } from '../src/app-identity.ts'
import { resolveDesktopAppId } from '../scripts/desktop-release-environment.mjs'

const manifestPath = fileURLToPath(new URL('../package.json', import.meta.url))
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { desktop?: { appId?: string } }

describe('desktop application identity', () => {
  it('reads the manifest default and keeps it identical to the manifest', () => {
    expect(manifest.desktop?.appId).toBe('com.deepseek.harness.desktop')
    expect(desktopAppIdFromManifest(manifest)).toBe(manifest.desktop?.appId)
    expect(readDesktopAppIdFile(manifestPath)).toBe(manifest.desktop?.appId)
    expect(resolveDesktopAppId({})).toBe(manifest.desktop?.appId)
  })

  it('prefers the packaged identifier electron-builder writes into the manifest', () => {
    expect(desktopAppIdFromManifest({ ...manifest, dshDesktopAppId: 'com.example.packaged' }))
      .toBe('com.example.packaged')
    expect(resolveDesktopAppId({ DSH_DESKTOP_APP_ID: 'com.example.packaged' })).toBe('com.example.packaged')
  })

  it('rejects a missing or non reverse-DNS identifier', () => {
    expect(() => desktopAppIdFromManifest({})).toThrow('package.json declares neither')
    expect(() => desktopAppIdFromManifest({ desktop: { appId: 'not-reverse-dns' } })).toThrow('package.json declares neither')
    expect(() => resolveDesktopAppId({ DSH_DESKTOP_APP_ID: 'invalid' })).toThrow('must be a reverse-DNS identifier')
  })
})
