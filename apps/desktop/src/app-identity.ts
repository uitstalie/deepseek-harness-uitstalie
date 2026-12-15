/** Single source of the packaged application identifier used for OS notification grouping. */
import { readFileSync } from 'node:fs'

/** Fields of the application manifest that can carry the identifier. */
export interface DesktopManifestIdentity {
  /** Identifier electron-builder writes into the packaged manifest (`extraMetadata`). */
  readonly dshDesktopAppId?: unknown
  /** Manifest default used by development launches. */
  readonly desktop?: { readonly appId?: unknown } | undefined
}

const REVERSE_DNS = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/u

/**
 * Resolve the application identifier from the app manifest.
 * @param manifest - parsed `package.json` of the running application.
 * @returns the packaged identifier when present, else the manifest default.
 * @throws when neither field declares a reverse-DNS identifier.
 */
export function readDesktopAppIdFile(manifestPath: string): string {
  const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'))
  return desktopAppIdFromManifest(parsed as DesktopManifestIdentity)
}

/**
 * Resolve the application identifier from the app manifest file.
 * @param manifestPath - absolute path to the running application's `package.json`.
 * @returns the packaged identifier when present, else the manifest default.
 */

export function desktopAppIdFromManifest(manifest: DesktopManifestIdentity): string {
  for (const value of [manifest.dshDesktopAppId, manifest.desktop?.appId]) {
    if (typeof value === 'string' && REVERSE_DNS.test(value)) return value
  }
  throw /* plain-error: legacy */ new Error('desktop: package.json declares neither dshDesktopAppId nor desktop.appId')
}
