/**
 * Shared declarations for package.json fields and plugin display metadata.
 * Each reader owns JSON validation and resolved defaults.
 * @module @deepseek-ai/dsh-package-manifest/types
 */

/** Package identity and metadata; local profile readers may accept a partial declaration. */
export interface DshPackageManifest {
  /** Published npm package name. */
  name: string
  /** Published npm package version. */
  version: string
  /** Package summary for discovery and display. */
  description?: string
  /** SVG, PNG, JPEG, or WebP file relative to this manifest's directory, at most 256 KiB and contained there after realpath resolution. */
  icon?: string
  /** Prevent npm publication, for example for local profile projects. */
  private?: boolean
  /** Packages installed alongside this package. */
  dependencies?: Record<string, string>
  /** Packages that may be absent when installation or platform checks skip them. */
  optionalDependencies?: Record<string, string>
  /** Compatible versions of packages supplied by the consuming project. */
  peerDependencies?: Record<string, string>
  /** Runtime requirements; DSH compatibility is declarative until a reader enforces it. */
  engines?: DshEnginesManifest
  /** DSH-specific author declarations. */
  dsh?: DshManifest
}

/** Public author fields under `package.json.dsh`; a package may declare several roles. */
export interface DshManifest {
  /** Manifest format version, independent of the npm package and Session format versions. */
  manifestVersion?: 1
  /** Bundle metadata consumed by the profile launcher. */
  bundle?: DshBundleManifest
  /** Profile metadata consumed by the profile launcher. */
  profile?: DshProfileManifest
  /** Client module loading and build metadata. */
  client?: DshClientManifest
}

/** Literal text or translations indexed by lowercase language id, with a required English fallback. */
export type LocalizedText = string | { readonly en: string; readonly [locale: string]: string }

/** Validated plugin display fields and diagnostics from exported locales, manifests, or icon files. */
export interface PluginLocalizedMeta {
  /** Display title; omission preserves the consumer's technical-name fallback. */
  readonly title?: LocalizedText
  /** Display introduction after locale and package-field fallback. */
  readonly description?: LocalizedText
  /** Base64 image data URL from a package root's manifest icon or an exported `<specifier>/icon`; render as an image, not inline markup. */
  readonly icon?: string
  /** Unmodified local metadata diagnostic; the plugin remains manageable. */
  readonly error?: string
}

/** Runtime version requirements under `package.json.engines`. */
export interface DshEnginesManifest {
  /** Compatible DSH versions as a SemVer range, including an exact version. */
  dsh?: string
  /** Compatible Node.js versions. */
  node?: string
  /** Compatible npm versions. */
  npm?: string
  /** Requirements for additional runtimes or package managers. */
  [engine: string]: string | undefined
}

/** The configuration layer exported by a bundle package. */
export interface DshBundleManifest {
  /** Supported Node Host platform names; omission allows every operating system. */
  platforms?: string[]
  /** One patch file path, or an ordered list applied in sequence, each relative to the declaring package root. */
  patch: string | string[]
  /** Allow listing in Plugins and recommendation catalogs before the profile enables or installs the bundle. Defaults to true. */
  listedByDefault?: boolean
  /** Plugin-owned data paths below the Harness home that removal may offer to delete; default removal keeps them. */
  cleanup?: DshBundleCleanupEntry[]
  /**
   * Configuration-named directories outside the Harness home whose verified plugin entries removal may offer
   * separately; default removal keeps them.
   */
  externalCleanup?: DshBundleExternalCleanupEntry[]
  /** Bundle package names this bundle needs to work; the launcher and plugin manager resolve, install, and select them first. */
  requires?: string[]
}

/** One plugin-owned file or directory declared for optional removal cleanup. */
export interface DshBundleCleanupEntry {
  /** Stable identifier used by cleanup requests. */
  id: string
  /** Path relative to the Harness home; absolute paths and traversal are rejected by the Host. */
  path: string
  /** Whether the path names one file or a directory tree. */
  kind: 'file' | 'directory'
  /** Localized user-facing name. */
  title: string | { readonly en: string; readonly [locale: string]: string }
}

/** One configuration-named directory outside the Harness home offered for separate optional cleanup. */
export interface DshBundleExternalCleanupEntry {
  /** Stable identifier used by cleanup requests. */
  id: string
  /** Localized user-facing name of the entries this declaration owns. */
  title: LocalizedText
  /** Composition row id whose effective config names the directory. */
  rowId: string
  /** Config field holding the directory; absent or empty selects {@link defaultDirectory}. */
  field: string
  /** Directory below the current user home used when the config field is unset. */
  defaultDirectory: string
  /** Prefix of the direct child directories this plugin owns inside the destination. */
  entryPrefix: string
  /** Manifest file inside each owned entry; its `format: 1`, `name`, and `home` must match the entry and Harness home. */
  entryManifest: string
}

/** The bundle composition declared by a profile directory. */
export interface DshProfileManifest {
  /** Ordered bundle layer list, using installed package names. */
  bundles?: string[]
}

/** Client module declaration read by client-modules and the client build. */
export interface DshClientManifest {
  /** Client platform identifier; the Web consumer selects `web`. */
  platform: string
  /** Informational package-name dependencies, not Cordis service injection. */
  inject?: string[]
  /** Boot phase-one registration barrier; absent means the shared application batch. */
  immediately?: boolean
  /**
   * Exact module-table requests beyond the implicit client baseline, including
   * subpaths such as `<pkg>/client`; absent means baseline externals only.
   * Type-only imports are erased and create no module request.
   */
  external?: string[]
}
