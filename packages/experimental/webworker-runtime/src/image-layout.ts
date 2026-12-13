/**
 * Image layout contract shared by the packer and the worker host: the virtual
 * root, where the manifest sits inside the image, where lazy archives sit beside
 * it, and the working directories every image carries empty. One definition, two
 * consumers — the packer writes this layout, the worker host mounts it.
 */

/** Default virtual root; the runtime mounts the image here unless told otherwise. */
export const DEFAULT_ROOT = '/dsh'

/**
 * Leaf name of the packed base image: one gzip member holding the ustar archive.
 * The app build writes it beside the page and the page's boot fetches it from
 * there, so the extension is part of what a deployment serves.
 */
export const IMAGE_FILE_NAME = 'vfs-image.tar.gz'

/** Image path of the manifest the runtime reads before it wraps a single module. */
export const IMAGE_MANIFEST_PATH = 'config/vfs-manifest.json'

/**
 * Directory, relative to the base image URL, holding the lazy chunk archives:
 * `lazy/<sha256 of the archive>.tar.gz`, one page chunk each.
 */
export const IMAGE_LAZY_DIRECTORY = 'lazy'

/** Home directory under the root; the process shim's `DSH_HOME`/`HOME` default. */
export const IMAGE_HOME_DIRECTORY = 'home'

/**
 * Config fields the Worker requires on Loader rows, by row id. The packer writes them into the image's home patch
 * (`home/cordis.patch.yml`) over each row's composed config: the Worker carries no Zstandard codec, so JSONL Session
 * logs stay plaintext.
 */
export const PLATFORM_ENTRY_CONFIG: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'session-persistence-jsonl': { compression: 'none' },
  // The Worker has no `node:sqlite`, so the domain data form routes to the JSON backend the profile already composes
  // instead of awaiting a SQLite backend that cannot exist here.
  'storage-domain': { routes: { superagent_dispatch: 'json' } },
}

/**
 * Loader rows the Worker deployment does not load, by row id. The packer writes them into the image's home patch as
 * `disabled: true`: a row whose plugin opens a resource the Worker cannot provide fails at startup, which is further
 * from the deployment that composed it than the image is.
 */
export const PLATFORM_DISABLED_ENTRIES: readonly string[] = [
  // Opens its database file in `apply`, and the Worker host has no `node:sqlite` to open it with.
  'storage-sqlite',
]

/** Working directories the host tree expects to exist, empty. */
export const IMAGE_EMPTY_DIRECTORIES: readonly string[] = ['home/', 'workspace/', 'tmp/']

/**
 * Top-level directories an overlay archive may populate. Runtime code,
 * configuration, and the lowering manifest remain owned by the base image.
 */
export const IMAGE_OVERLAY_DIRECTORIES: readonly string[] = ['home', 'workspace']

/**
 * Identity of the lowered code shape, recorded in the image manifest by the
 * packer and required by the worker host: an image lowered by an older transform
 * would otherwise run against newer wrapper semantics. Bump on any change to
 * emitted code or to {@link WRAPPER_PARAMS}.
 */
export const LOWERING_VERSION = 'dsh-worker-transform/1'

/**
 * Free variables a lowered body expects from its wrapper, in order.
 *
 * Part of the image layout rather than of the transform, because the loader
 * wraps bodies it never parses: the packer emits against these names and the
 * worker binds them, with no compiler in the worker bundle to agree with.
 */
export const WRAPPER_PARAMS = [
  'exports', 'require', 'module', '__filename', '__dirname', '__dsh$meta', '__als',
] as const
