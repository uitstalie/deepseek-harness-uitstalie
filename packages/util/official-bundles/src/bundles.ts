/** The bundle package names the dsh installation selects, offers, installs on demand, or retires. */

/** Installation-owned defaults used when a shipped profile is first opened. */
export interface ProfileTemplate {
  /** Ordered bundle layer list. */
  bundles: readonly string[]
}

const BASE = '@deepseek-ai/dsh-base'
const WEB = '@deepseek-ai/dsh-web-app'
const SESSION_SEARCH = '@deepseek-ai/dsh-experimental-session-search'
/** The Web surface's bundle layers; the Desktop application initializes its profile from the same list. */
const WEB_BUNDLES: readonly string[] = [BASE, WEB, SESSION_SEARCH]
/** The Web and Desktop default lists from before session search became an optional bundle. */
const WEB_WITHOUT_SESSION_SEARCH: readonly string[] = [BASE, WEB]

/** The shipped profile templates auto-initialized on first use, by name. */
export const PROFILE_TEMPLATES: Record<string, ProfileTemplate> = {
  acp: {
    bundles: [BASE, '@deepseek-ai/dsh-acp-app', SESSION_SEARCH],
  },
  web: {
    bundles: WEB_BUNDLES,
  },
  headless: {
    bundles: [BASE, '@deepseek-ai/dsh-headless', SESSION_SEARCH],
  },
  sdk: {
    bundles: [BASE, '@deepseek-ai/dsh-sdk-app'],
  },
  'sdk-minimal': {
    bundles: ['@deepseek-ai/dsh-sdk-minimal'],
  },
}

/**
 * Installation-owned bundle tuples that an earlier release wrote into a shipped profile; app-boot replaces an exact
 * match of any tuple with the {@link PROFILE_TEMPLATES} entry of the same name and leaves every other list untouched.
 */
export const INSTALLATION_OWNED_PROFILE_TUPLES: Readonly<Record<string, readonly (readonly string[])[]>> = {
  web: [
    WEB_WITHOUT_SESSION_SEARCH,
  ],
  headless: [
    [BASE, WEB, '@deepseek-ai/dsh-headless'],
    [BASE, '@deepseek-ai/dsh-headless'],
  ],
}

/** Defaults for a profile an application initializes itself rather than `dsh --profile`. */
export interface ApplicationProfileDefaults {
  /** Ordered bundle layer list the installation writes. */
  readonly bundles: readonly string[]
  /** Exact earlier lists the installation wrote for this profile. */
  readonly retired: readonly (readonly string[])[]
}

/**
 * Defaults for application-owned profiles: the profile is created by an
 * application, but the installation still owns the bundle list it starts with,
 * so an installation-owned list an earlier release wrote must migrate like a
 * shipped template. The caller loads the profile by this name and asks app-boot
 * to migrate it; a list a person edited is left untouched.
 */
export const APPLICATION_PROFILE_DEFAULTS: Readonly<Record<string, ApplicationProfileDefaults>> = {
  // The Desktop application initializes its profile from the Web template
  // ([project manager](../../../../apps/desktop/src/project-manager.ts)).
  desktop: { bundles: WEB_BUNDLES, retired: [WEB_WITHOUT_SESSION_SEARCH] },
}

/** Bundles an earlier release shipped and the installation no longer carries; app-boot removes them from profiles. */
export const RETIRED_BUNDLES: ReadonlySet<string> = new Set([
  // The Web composition mounts Schedule itself
  // ([upgrade guide](../../../../docs/upgrade-guide/v0.2.0-rc.2/schedule-bundle-retired/guide.md)).
  '@deepseek-ai/dsh-experimental-schedule-bundle',
  '@deepseek-ai/dsh-experimental-agent-team-profile',
  // The Web composition mounts personalized recommendations itself
  // ([upgrade guide](../../../../docs/upgrade-guide/v0.2.2-rc.5/personalized-recommendations-bundle-retired/guide.md)).
  '@deepseek-ai/dsh-personalized-recommendations',
])

/** The bundle list a `dsh plugin` init uses for a name with no shipped template. */
export const DEFAULT_PROFILE_BUNDLES: readonly string[] = ['@deepseek-ai/dsh-base']

/**
 * The bundles the dsh installation ships for a person to switch on: each a
 * runtime dependency of the installation that declares `dsh.bundle.patch`,
 * an `icon`, and `./locale/*.json` display metadata, and offered by the plugin
 * manager when listed; a template may select one by default (session search in
 * acp, web, and headless), and the rest stay switched off. `sdk` does not select
 * session search: the embedded SDK's host owns the storage directory, and
 * creating a sqlite store on a path the host did not choose would overstep it;
 * an SDK embedder enables the bundle when it wants session search.
 * ([rationale](../../../../.agents/notes/implemented/process/2026-09-15-shipped-optional-bundles.md),
 * [admission](../../../../.agents/notes/implemented/architecture/2026-09-21-experimental-capabilities-as-optional-bundles.md)).
 */
export const OPTIONAL_BUNDLES: readonly string[] = [
  '@deepseek-ai/dsh-cua-bundle',
  '@deepseek-ai/dsh-cua-mcp',
  '@deepseek-ai/dsh-timeline',
  '@deepseek-ai/dsh-office-frame-forwarding-bundle',
  '@deepseek-ai/dsh-experimental-session-search',
  '@deepseek-ai/dsh-experimental-ralph-bundle',
  '@deepseek-ai/dsh-experimental-terminal-bundle',
  '@deepseek-ai/dsh-experimental-badge-skill-bundle',
  '@deepseek-ai/dsh-experimental-session-titles-bundle',
  '@deepseek-ai/dsh-experimental-voice-input-bundle',
  '@deepseek-ai/dsh-read-aloud-bundle',
  '@deepseek-ai/dsh-experimental-cot-translation-bundle',
  '@deepseek-ai/dsh-experimental-auto-review',
  '@deepseek-ai/dsh-experimental-inspector-profile',
  '@deepseek-ai/dsh-experimental-liveshare',
  '@deepseek-ai/dsh-experimental-plugin-market-bundle',
  '@deepseek-ai/dsh-experimental-tool-worktree',
  '@deepseek-ai/dsh-experimental-forge-bundle',
  '@deepseek-ai/dsh-deepseek-chat-import',
  '@deepseek-ai/dsh-session-auto-resume',
  '@deepseek-ai/dsh-client-ui-connectors',
  '@deepseek-ai/dsh-client-ui-environment',
]

/** Public DSH release members available through the ordinary on-demand bundle installer. */
export const ON_DEMAND_BUNDLES: readonly string[] = [
  '@deepseek-ai/dsh-subagent-claude-code',
  '@deepseek-ai/dsh-subagent-codex',
]

/**
 * The official connector bundles: public DSH release members published at the DSH version and installed separately.
 * The installation does not ship them, and the plugin manager does not list one until a profile installs it.
 * `OFFICIAL_CONNECTOR_CATALOG` embeds their metadata in this order.
 */
export const CONNECTOR_BUNDLES: readonly string[] = [
  '@deepseek-ai/dsh-feishu',
  '@deepseek-ai/dsh-wecom',
  '@deepseek-ai/dsh-dingtalk',
  '@deepseek-ai/dsh-tencent-meeting',
  '@deepseek-ai/dsh-notion',
  '@deepseek-ai/dsh-tencent-docs',
  '@deepseek-ai/dsh-linear',
]
