/** The bundle package names the dsh installation selects, offers, installs on demand, or retires. */

/** Installation-owned defaults used when a shipped profile is first opened. */
export interface ProfileTemplate {
  /** Ordered bundle layer list. */
  bundles: readonly string[]
}

/** The shipped profile templates auto-initialized on first use, by name. */
// The default lists stay literal: the product and isolation verifiers read them
// from this declaration to prove which packages a default installation mounts.
export const PROFILE_TEMPLATES = {
  acp: {
    bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-acp-app', '@deepseek-ai/dsh-experimental-session-search'],
  },
  web: {
    bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-experimental-session-search'],
  },
  headless: {
    bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless', '@deepseek-ai/dsh-experimental-session-search'],
  },
  sdk: {
    bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app'],
  },
  'sdk-preset': {
    bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app', '@deepseek-ai/dsh-sdk-preset'],
  },
  'sdk-minimal': {
    bundles: ['@deepseek-ai/dsh-sdk-minimal'],
  },
  'cua-mcp': {
    bundles: ['@deepseek-ai/dsh-cua-mcp'],
  },
} as const satisfies Record<string, ProfileTemplate>

/** Resolve a shipped template's bundle list, refusing a name this module does not ship. */
function templateBundles(name: string): readonly string[] {
  const template = Object.hasOwn(PROFILE_TEMPLATES, name)
    ? PROFILE_TEMPLATES[name as keyof typeof PROFILE_TEMPLATES]
    : undefined
  if (template === undefined) throw /* plain-error: legacy */ new Error(`official-bundles: no profile template named ${name}`)
  return template.bundles
}

/**
 * Installation-owned bundle tuples that an earlier release wrote into a shipped profile; app-boot replaces an exact
 * match of any tuple with the {@link PROFILE_TEMPLATES} entry of the same name and leaves every other list untouched.
 */
export const INSTALLATION_OWNED_PROFILE_TUPLES: Readonly<Record<string, readonly (readonly string[])[]>> = {
  web: [
    ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'],
  ],
  headless: [
    ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-headless'],
    ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless'],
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
  desktop: {
    bundles: templateBundles('web'),
    retired: [['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']],
  },
}

/** Bundles an earlier release shipped and the installation no longer carries; app-boot removes them from profiles. */
export const RETIRED_BUNDLES: ReadonlySet<string> = new Set([
  // The Web composition mounts Schedule itself
  // ([upgrade guide](../../../../docs/upgrade-guide/v0.2.0-rc.2/schedule-bundle-retired/guide.md)).
  '@deepseek-ai/dsh-experimental-schedule-bundle',
  '@deepseek-ai/dsh-experimental-agent-team-profile',
  '@deepseek-ai/dsh-experimental-ralph-bundle',
  // The Web composition mounts personalized recommendations itself
  // ([upgrade guide](../../../../docs/upgrade-guide/v0.2.2-rc.5/personalized-recommendations-bundle-retired/guide.md)).
  '@deepseek-ai/dsh-personalized-recommendations',
  // The Web composition mounts the DeepSeek chat import row itself; the package stays installed as its plugin
  // ([upgrade guide](../../../../docs/upgrade-guide/v0.2.3-alpha.4/deepseek-chat-import-bundle-retired/guide.md)).
  '@deepseek-ai/dsh-deepseek-chat-import',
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
 * ([rationale](../../../../.agents/notes/archived/process/2026-09-15-shipped-optional-bundles.md),
 * [admission](../../../../.agents/notes/implemented/architecture/2026-09-21-experimental-capabilities-as-optional-bundles.md)).
 */
export const OPTIONAL_BUNDLES = [
  '@deepseek-ai/dsh-timeline',
  '@deepseek-ai/dsh-office-frame-forwarding-bundle',
  '@deepseek-ai/dsh-experimental-session-search',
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
  '@deepseek-ai/dsh-session-auto-resume',
  '@deepseek-ai/dsh-client-ui-connectors',
  '@deepseek-ai/dsh-client-ui-exec-host',
] as const satisfies readonly string[]

/**
 * Optional bundles that a shipped profile template selects by default while they remain experimental. The default
 * product isolation gate otherwise keeps experimental packages out of shipped templates; the fork keeps session
 * search on for the `acp`, `web`, and `headless` profiles (and the Desktop default derived from `web`), so that
 * decision is declared here and the gate exempts only these names and their runtime dependency closure. Every other
 * optional bundle selected by a template still fails. The bundle itself stays optional: a person can switch it off.
 * ([design](../../../../docs/design/v4/2026-12-08-alpha4-接口适配.md) §6,
 * [upgrade guide](../../../../docs/upgrade-guide/v0.2.3-alpha.4/session-search-bundle-owned/guide.md)).
 */
// BEGIN uitstalie-deepseek-flash, 2026/12/11, session-search 是默认选中的可选 bundle，隔离门禁按此显式集合放行
export const DEFAULTED_OPTIONAL_BUNDLES: readonly string[] = [
  '@deepseek-ai/dsh-experimental-session-search',
]
// END uitstalie-deepseek-flash

/**
 * The optional bundles one shipped profile's template selects by default: the declared defaults that this template
 * lists. A profile without a shipped template, and one whose template lists no default, select none.
 * @param profile - Shipped profile template name.
 * @param enabled - whether the branch defaults are active; `false` selects none.
 * @returns Those bundle names, in declaration order.
 *
 * The name avoids `default` so a library entry stays a plain-module re-export (`doc-standard`).
 */
export function profileSelectedOptionalBundles(profile: string, enabled = true): readonly string[] {
  if (!enabled) return []
  const template = Object.hasOwn(PROFILE_TEMPLATES, profile)
    ? PROFILE_TEMPLATES[profile as keyof typeof PROFILE_TEMPLATES]
    : undefined
  if (template === undefined) return []
  return DEFAULTED_OPTIONAL_BUNDLES.filter(name => (template.bundles as readonly string[]).includes(name))
}

/** Public DSH release members available through the ordinary on-demand bundle installer. */
export const ON_DEMAND_BUNDLES = [
  '@deepseek-ai/dsh-subagent-claude-code',
  '@deepseek-ai/dsh-subagent-codex',
] as const satisfies readonly string[]

/**
 * The official connector bundles: public DSH release members published at the DSH version and installed separately.
 * The installation does not ship them, and the plugin manager does not list one until a profile installs it.
 * `OFFICIAL_CONNECTOR_CATALOG` embeds their metadata in this order.
 */
export const CONNECTOR_BUNDLES = [
  '@deepseek-ai/dsh-feishu',
  '@deepseek-ai/dsh-wecom',
  '@deepseek-ai/dsh-dingtalk',
  '@deepseek-ai/dsh-tencent-meeting',
  '@deepseek-ai/dsh-notion',
  '@deepseek-ai/dsh-tencent-docs',
  '@deepseek-ai/dsh-linear',
] as const satisfies readonly string[]
