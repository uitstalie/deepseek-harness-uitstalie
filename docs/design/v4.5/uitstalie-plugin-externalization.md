# Self-developed plugins as installable bundles

English | [中文](uitstalie-plugin-externalization.zh.md)

Status: frozen design | 2026-12-22 | The nine first-round decisions, the five final confirmations, and the last two placement decisions are recorded. The grouping, DSH-source packaging, cleanup, dependency, profile-scope, removal, and placement decisions are frozen; no design question remains open. This is design-only: no code, profile configuration, installed RPM, or Session data is changed, no plugin is installed, no package is deleted or merged, and nothing is pushed.

## 1. Recorded decisions

**First round (2026-12-21).**

1. **Install channel:** follow the Plugins page Connectors card pattern (`@deepseek-ai/dsh-client-ui-connectors`): a catalog group in the Plugins page installs and opens the self-developed plugins; the existing plugin installation path remains available for custom content.
2. **Defaults and dependencies:** the plugins are enabled by default, and plugins may depend on other plugins (B requires A to work).
3. **Family split:** the self-developed packages are re-split into two parts: FWK and 大肥鱼.
4. **Built-in remainder:** branch feature switches and parts that require source changes stay built in.
5. **Settings home:** every plugin setting is presented on plugin pages; no self-developed settings entry stays in the Settings page.
6. **Uninstall cleanup:** uninstall shows a cleanup plan that lists what can be cleaned and what remains.
7. **Workspace-tools protection:** removal protection for workspace-tools is decided by the situation found at removal time.
8. **Versioning:** versions follow the DSH source release; the plugins are not released separately.
9. **Writing lint:** `tool-writing-lint` becomes its own standalone plugin.

**Final confirmations (2026-12-22).**

1. **Regroup and review:** the FWK/大肥鱼 mapping is accepted, but unnecessary or separable items are re-reviewed: `llm-plus` and `models-dev` go into one plugin; `common-view` may be unnecessary because a view mechanism already exists; the `.dsh` packages go together; memory goes together; personality goes together; workspace and super-agent packages go together; remaining packages are regrouped the same way and deletable items are evaluated.
2. **Distribution:** package together with the DSH source.
3. **Cleanup:** show deletion items; keep by default and provide a visible optional deletion choice.
4. **Dependencies:** accepted: add `dsh.bundle.requires` and dependency-aware install, enable, disable, and remove.
5. **Default scope:** default enablement applies only to Web and Desktop profiles.

**Last placement decisions (2026-12-22).**

1. **Remove common-view:** `common-view` is removed.
2. **Merge persona-card:** `persona-card` is merged into the personality plugin first.

## 2. Final package grouping

The family split remains FWK and 大肥鱼. Each family now contains thematic plugin bundles, each with its own plugin page. The table is the final grouping mapping; working bundle names are not final package names.

| Plugin (working name) | Family | Packages | Requires | Plugin page |
|---|---|---|---|---|
| `uitstalie-fwk-core` | FWK | dafeiyu, ui-dafeiyu, system-environment | None | Capability list (today's `capabilities` page) |
| `uitstalie-dsh` | FWK | store-atom, tool-dsh-store, ui-tool-dsh-store, agent-instructions-plus | `uitstalie-fwk-core` | `.dsh` rules and store configuration; rules sidebar entry |
| `uitstalie-models` | FWK | models-dev, llm-plus, ui-models-dev | Existing `llm-pi-ai` adapter only | models.dev catalog page |
| `uitstalie-workspace` | FWK | workspace-tools tools (tasks, dispatch, messages, intents, artifacts, records, super-agent `read_inputs`) | `uitstalie-fwk-core` | Workspace and super-agent configuration |
| `uitstalie-token-calculator` | FWK | token-calculator | `uitstalie-fwk-core` | Token calculator page |
| `uitstalie-home-backup` | FWK | home-backup | None (uses system-environment when present) | Home-backup configuration |
| `uitstalie-writing-lint` | FWK standalone | tool-writing-lint with its own rule reader | None | Writing-lint page |
| `uitstalie-memory` | 大肥鱼 | memory, ui-memory | `uitstalie-fwk-core` | Memory form |
| `uitstalie-personality` | 大肥鱼 | personality, ui-personality, persona-card | `uitstalie-fwk-core`, `uitstalie-dsh` | Output-style, writing-rules, and persona-card forms |

- **Not in a plugin:** `feature` stays built in per decision 4. `common-view` is in the removal plan. The workspace storage route and mirror remain a built-in component. Official built-in plugins keep their current rows and settings pages.
- **common-view removal (decided).** No package or application imports `common-view`; outside its own directory it appears only in the branch web-app row, web-app and test-support dependencies, a parity exception, and generated catalogs. All its contributions default off (`sessionRowAction: false`, `takeoverArchive: false`, `scaffold: false`), so an unconfigured installation adds no UI; its task record says the pending slices were abandoned on 2026-10-12 and the parked work stays default-off and outside the product path (`goal/mission/task24.md:54`; `goal/mission/task35.md:39`). The official client already has its own slot and conversation view mechanisms (`ui-conversation.views`, `ui-conversation/README.md`). The removal plan includes deleting `common-view` from packages, its web-app row and dependency, test-support reference, parity exception, and generated catalog references; no package is deleted or merged in this design round, and implementation has no product behavior change.
- **system-environment.** It is a shared path/platform helper consumed by store-atom and home-backup (and listed in generated catalogs); no package outside `packages/uitstalie/` depends on it. It is not deleted or exposed as a separate plugin: it stays an internal package of the FWK core plugin.
- **models plugin.** `llm-plus` is a two-file catalog mapper over `ctx.piAiCatalogs` and has no adapter, OAuth flow, or duplicate of `llm-pi-ai`; `models-dev` provides the catalog service and `ui-models-dev` the page. They stay together in one plugin; keeping them as separate internal packages is acceptable, with merging `llm-plus` into `models-dev` as an optional internal cleanup.
- **token-calculator.** The official `dsh-token-meter` is a replay-based heuristic for session pressure; token-calculator supplies an exact offline DeepSeek V4 BPE tokenizer and the `count_tokens` tool. They do not duplicate each other, so token-calculator stays as a separate plugin, not a deletion candidate.
- **home-backup and persona-card.** No other package provides the scheduled home backup; it stays a separate utility plugin. `persona-card` is an off-by-default role-play capability and differs from the official deployment persona preset; it is merged into the personality plugin first. The merge keeps its capability off by default, adds its package and row to the personality plugin, and puts its configuration on the personality plugin page; it has no separate plugin page or uninstall entry, and its files stay plugin-owned data of the personality plugin for cleanup.

## 3. Connector-style catalog and DSH-source distribution

**What is adopted from the Connectors card.** A shipped catalog UI bundle registers sections in the Plugins page through `ctx.pluginSections` and details through `plugins.section.detail`, like `@deepseek-ai/dsh-client-ui-connectors`. Static package names, titles, descriptions, icons, and previews are embedded in the catalog so missing plugins are visible offline; installed entries are claimed and open the standard package detail page with switch and Remove; missing entries show Install; installed entries keep running when the catalog bundle is off (`packages/experimental/client-ui-connectors/README.md:30,32`; `packages/experimental/client-ui-connectors/src/client/connectors.ts:15-22`). The self-developed catalog provides FWK and 大肥鱼 sections with one entry per plugin in section 2; default profiles show them installed, removed profiles show Install, and the existing Add plugin path remains for custom packages. The custom MCP editor is not repurposed.

**DSH-source packaging and install targets.**

- All plugin packages stay in the DSH monorepo, keep the DSH release version, and are packed as tarballs by the DSH source build. The build already packs private branch packages as tarballs (`apps/desktop/scripts/pack-local-packages.ts:55-65`), and Desktop already validates a local tarball set with a descriptor containing name, version, file, bytes, and integrity (`apps/desktop/src/core-package-set.ts:7-44,109-123`). The design adds a separate plugin artifact set with the same descriptor fields; it is not part of the dsh or Desktop Host dependency closure.
- Plugin tarballs ship in the DSH installation's artifact directory but are not dependencies of `dsh`, the Desktop Host, `dsh-base`, or `dsh-web-app`, and are not materialized in runtime `node_modules`. Otherwise the plugin manager treats them as installation-supplied bundles with no `source`, and ordinary Remove does not apply (`packages/boot/plugin-manager/README.md:48`; `packages/client/ui-plugin-manager/README.md:139`).
- Source Web and development Desktop resolve a plugin target to `link:<absolute workspace package directory>` through the existing source install target (`packages/boot/plugin-manager/README.md:54`). A packaged DSH installation resolves the same plugin name and running DSH version to its shipped tarball; the installer copies the tarball into a profile-owned directory (for example `plugin-packages/`) after checking version and integrity, records a `file:` profile dependency, and selects the bundle. The copy keeps the dependency path stable across DSH upgrades and keeps the package a removable profile dependency.
- The plugin manager already accepts absolute tarball and local path specs and installs them with pnpm (`packages/boot/plugin-manager/src/install-spec.ts:74-85`). The new resolver replaces the connector registry target for self-developed plugins: no network or registry is used, and the catalog's Install action opens the same install dialog with the local tarball spec. Default installation for Web and Desktop runs the same resolution during profile initialization or migration.
- Uninstall deselects the bundle and runs `pnpm remove`; the plugin's tarball remains in the installation artifact set so the catalog can reinstall it. A profile-owned tarball may be removed by the visible cleanup step. Neither path deletes user data. Version and update follow DSH: there is no independent plugin release, version list, or update control; a DSH upgrade replaces the artifact set and migrates profile dependencies and selections to the new version. Rollback to an older DSH installation requires deselecting and removing the external profile dependencies first, or built-in rows and bundle rows can compose twice.
- Offline installation works because the tarballs travel with the installation. A DSH upgrade that cannot install the new tarballs reports the failure rather than leaving an enabled bundle with missing code. Headless, ACP, and SDK profiles are not default-enabled and receive no Web catalog; a manual install there uses the existing source-link or local-tarball path.

## 4. Default enablement, profile scope, and plugin dependencies

- **Scope.** Only Web and Desktop profiles install and select the self-developed plugins by default. Headless, ACP, and SDK profiles do not select them, and their host-only capabilities are not default-installed. Existing Web and Desktop profiles gain the default plugins through migration; new profiles gain them during initialization. Users may still switch off or remove any default plugin.
- **Profile dependencies.** Default plugins are installed as profile dependencies, not as installation-supplied bundles. The current installer migration replaces only exact installation-owned bundle tuples (`packages/util/official-bundles/src/bundles.ts`), so a new Web/Desktop initialization and migration path must copy the tarballs, install the dependencies, and append the bundle selections. The catalog stays the reinstall path after removal.
- **Dependency declaration.** Add `requires` to the bundle manifest, proposed as `dsh.bundle.requires` (an array of bundle package names). `DshBundleManifest` today declares only `platforms`, `patch`, and `listedByDefault` (`packages/util/package-manifest/src/types.ts:71-78`). Package management reconciles direct profile dependencies that declare a bundle into `dsh.profile.bundles` (`packages/boot/app-boot/src/profile-plugins.ts:98-130`), but transitive npm dependencies do not become profile dependencies and their bundle layers are not selected.
- **Install and enable.** The plugin manager resolves the `requires` closure before installation and enablement. Each required bundle becomes an installed direct profile dependency and is selected before the dependent bundle; missing requirements install from the same local-artifact or source-link target; the selection order puts dependencies first; a failed closure install restores the profile manifest and lockfile. Missing requirements are reported as plugin diagnostics rather than leaving a partly working bundle.
- **Disable and remove.** Disabling or removing A while an enabled B requires A is refused with the dependent list and an optional cascade that disables or removes dependents first. A cascade removes dependents before the dependency. The uninstall plan lists dependencies left without an enabled dependent as optional removals, not automatic removals. Cleanup never removes a dependency another enabled bundle still requires.
- **Required edges.** `uitstalie-dsh`, `uitstalie-memory`, `uitstalie-workspace`, `uitstalie-token-calculator`, and `uitstalie-personality` require the FWK core; `uitstalie-personality` also requires the `.dsh` plugin for the global store; persona-card is part of the personality plugin and has no separate dependency edge; `uitstalie-writing-lint`, `uitstalie-models`, and `uitstalie-home-backup` have no self-developed requirement.

## 5. Settings on plugin pages

All self-developed UI packages stop registering `settings.section`. The Settings page then contains no FWK or 大肥鱼 setting; it keeps the official sections and the Plugins navigation entry.

| Current `settings.section` | Owner UI | New plugin-page home |
|---|---|---|
| `capabilities` | ui-dafeiyu | FWK core plugin page |
| `models-dev` | ui-models-dev | models plugin page |
| `output-style` | ui-personality | personality plugin page |
| `writing-rules` | ui-personality | personality plugin page |
| `memory` | ui-memory | memory plugin page |

- **Registration form.** Use `plugins.bundle.config` keyed by the bundle package name; use `plugins.row.config` keyed `<package name>#<row id>` only when a row needs its own Configure page. `plugins.item` stays reserved for official plugin pages. Registration exists only while the bundle is on, so a switched-off plugin shows no settings page (`packages/client/ui-plugin-manager/README.md:98,108,110`; `packages/client/ui-plugin-manager/src/client/slot-contract.ts:297-321`).
- **Data and persistence stay unchanged.** Forms continue to use `configForms` for volatile profile config, `remote.personality` for harness-home files, and `remote.dafeiyu` for capability state. Fields that are YAML-only today stay YAML-only; if they get a form, it goes on that plugin's page, never in Settings. Plugins without a current UI form (`.dsh`, workspace, token calculator, home backup, writing lint) get their configuration on their own plugin pages when a form exists; persona-card configuration is on the personality plugin page.
- **Provider links.** `ui-dafeiyu` opens provider pages through `settings.sectionId` and the Settings `openSection` callback today (`packages/uitstalie/dafeiyu/src/api.ts:864,884-885`; `packages/uitstalie/ui-dafeiyu/src/client/CapabilitiesSection.tsx:63,89-97`; `packages/uitstalie/memory/src/api.ts:271`). The provider link must target the provider's plugin page and section through plugin-page navigation (for example `pluginNavigation.openBundle` plus a section anchor). This is an implementation and verification item.
- **Multiple forms per page.** The core, models, `.dsh`, workspace, memory, and personality pages must render their groups or tabs with independent drafts and save controls. Each form keeps the existing form behavior and discards staged edits when the page is left.

## 6. Uninstall display and cleanup

- **Visible cleanup plan.** The uninstall confirmation shows the bundle and package version being removed; bundles that depend on it; bundles it requires and whether other enabled bundles still use them; profile `cordis.patch.yml` overrides that target its rows; plugin-owned data paths with sizes; a profile-owned tarball copy when used; and shared paths that will not be deleted (sessions, storages, workspace records and project documents, workspace `.dsh` rules and skills, user project files).
- **Default.** Uninstall keeps settings and data by default. The dialog provides visible optional checkboxes or actions to delete the listed plugin-owned settings and data; only items selected by the user are removed. Shared data is never offered for deletion.
- **Declared cleanup paths.** Each bundle declares its owned paths (for example personality files, the memory directory, the models cache, persona card files, and any copied tarball) in its cleanup metadata. The Host validates them under known roots, shows them with sizes, and refuses paths outside them. The home-backup destination lies outside `$DSH_HOME`, so it is shown separately with its own confirmation.
- **Patch cleanup.** Removing profile overrides touches only entries for the bundle's own row ids and only when the cleanup option is chosen; unrelated user overrides remain. A preview lists the exact entries before removal. Reinstall after keeping data reuses the previous settings and files; after deletion it starts with defaults.
- **Dependencies.** When removing a bundle leaves a dependency with no enabled dependent, the plan lists that now-unused dependency as an optional removal; it is not removed by default. The current plugin manager only restores `package.json` and `pnpm-lock.yaml` on failure and leaves user patch configuration and application data untouched (`packages/boot/plugin-manager/README.md:211,213`); the cleanup manifest, display, and optional deletion are new work.

## 7. Built-in boundary and workspace-tools protection

- **Built-in boundary.** `feature`, branch source changes inside official packages, the built-in workspace storage component, and official plugins stay in the installed DSH code. On 2026-12-21, 163 files outside `packages/uitstalie/` carry a `BEGIN uitstalie-deepseek-flash` marker; those changes remain source-level and cannot be moved into installable plugins. Disabling or removing a plugin cannot remove them; each feature switch reverts to its upstream behavior through the existing `feature` service.
- **Workspace storage split.** Extract the `workspace-storage-route` registration and mirrored workspace storage behavior from the removable `workspace-tools` bundle into a built-in component referenced by `dsh-base`, so the base bundle no longer imports the external package for its route row. The external workspace plugin consumes that service.
- **Workspace-tools removal guard (case by case).** With the built-in storage component, removing the workspace plugin keeps existing workspace data and storage access. At removal time, the plan blocks removal while active workspace sessions or dispatch tasks still run under the workspace plugin; otherwise it shows the cleanup plan, lists workspace records and project documents as retained, and allows removal. If a staged implementation leaves the storage route inside `workspace-tools`, removal is blocked whenever unified workspace storage or workspace data exists. Neither path deletes workspace records, sessions, storages, or project documents.
- **Verification.** The split must be verified against legacy and unified storage modes and against rollback to a DSH installation that still contains the built-in workspace-tools row; this read-only round did not run that verification.

## 8. Risks

**Risks.**

1. The plugin artifact set must stay out of the runtime dependency closure and profile overrides; otherwise plugin manager treats plugins as installation-supplied, loses their `source`, and ordinary Remove does not apply. Packaging and product-use checks must enforce this.
2. The local tarball resolver, copied profile artifact, and new default-install migration are new code. A failed upgrade or missing artifact must fail visibly instead of leaving default bundles selected without code.
3. Bundle dependency support does not exist yet. Closure install, dependency order, disable/remove refusal, and cascade behavior need implementation and tests, and a mistake can leave a bundle enabled without its service provider.
4. Moving all settings off Settings removes discoverability through Settings. Provider links from ui-dafeiyu, multiple forms on one bundle page, and form availability when a bundle is off all need verification.
5. Uninstall cleanup can delete user data if ownership declarations are wrong. Shared workspace data, home-backup destinations outside `$DSH_HOME`, and profile overrides need strict scope checks and defaults that keep data.
6. Splitting the workspace storage route out of workspace-tools changes a load-bearing path for existing unified workspace data; rollback and both storage modes must be verified before the tool bundle becomes removable.
7. The catalog section must coexist with standard Installed groups, the FWK and 大肥鱼 ownership claims, and default-installed entries without duplicate cards or hiding installed plugin details. Headless, ACP, and SDK profiles must not default-select Web client rows.
8. The regrouping changes packaging, profile templates, install dialogs, and product isolation checks; the common-view removal requires removing its web-app row and dependency, test-support dependency, parity exception, and generated catalog references.
9. Merging persona-card into personality moves its package, row, page, and cleanup ownership together; a partial merge can leave its capability or data paths orphaned.

## 9. Phases and rough effort

The ranges are planning estimates inferred from the current code paths, not measured work; they assume one developer familiar with the repository and exclude upstream review.

| Phase | Work | Rough estimate |
|---|---|---|
| 0. Freeze | Freeze the common-view removal inventory and final plugin package names and cleanup metadata | 0.5-1 day |
| 1. Dependency mechanism | Add `dsh.bundle.requires`, closure install and selection ordering, dependency-aware disable/remove, diagnostics, and tests | 4-7 days |
| 2. Packaging and catalog | Build the DSH-source plugin artifact set with descriptor and integrity, add the local-tarball resolver, and add the connector-style FWK/大肥鱼 catalog sections | 5-8 days |
| 3. Regroup and split | Split into `fwk-core`, `.dsh`, models, workspace, token-calculator, home-backup, writing-lint, memory, and personality (including persona-card); move settings pages; remove the old uitstalie rows and dependencies; delete common-view from packages, the web-app row and dependency, test-support reference, parity exception, and generated catalog references | 6-10 days |
| 4. Default install and migration | Add Web/Desktop default installation and migration, profile-owned tarball copies, DSH upgrade refresh, and rollback behavior | 4-7 days |
| 5. Cleanup, storage split, standalone lint | Add the cleanup manifest and visible optional deletion UI, split the workspace storage component into built-in code, make writing-lint standalone, and add the workspace removal guard | 4-7 days |
| 6. Verification and docs | Verify install, enable, disable, remove, dependency refusal, cleanup, offline install, migration, rollback, and storage modes; write the upgrade guide and update package docs | 3-5 days |

Rough total: 27-45 person-days across the phases; the estimates include the decided common-view removal and persona-card merge.

## 10. Evidence index

- First-round connector reference: `packages/experimental/client-ui-connectors/README.md:30,32`, `packages/experimental/client-ui-connectors/src/client/connectors.ts:15-22`, `packages/experimental/client-ui-connectors/src/client/ConnectorDetail.tsx:95-99`.
- DSH-source packaging precedents: `apps/desktop/scripts/pack-local-packages.ts:55-65`, `apps/desktop/src/core-package-set.ts:7-44,109-123`, `apps/desktop/scripts/prepare-dsh.ts:135-181`, `packages/boot/plugin-manager/src/install-spec.ts:74-85`, `packages/boot/plugin-manager/README.md:48,54`.
- Bundle manifest and profile activation: `packages/util/package-manifest/src/types.ts:71-78`, `packages/boot/app-boot/src/profile-plugins.ts:98-130`, `packages/util/official-bundles/src/bundles.ts` (`INSTALLATION_OWNED_PROFILE_TUPLES`, `APPLICATION_PROFILE_DEFAULTS`).
- common-view evidence: `packages/uitstalie/common-view/src/config.ts:36-50`, `packages/uitstalie/common-view/src/client/index.ts:73-106`, `packages/bundle/web-app/cordis.patch.uitstalie.yml:40-41`, `packages/bundle/web-app/package.json:116`, `packages/test-support/client-runtime/package.json:71`, `apps/cli/tests/profiles/sdk/parity-exceptions.ts:232`, `goal/mission/task24.md:54`, `goal/mission/task35.md:39`, `packages/client/ui-conversation/README.md` (Conversation view registry).
- Package consumers: `packages/uitstalie/store-atom/package.json:49`, `packages/uitstalie/home-backup/src/api.ts:107`, `packages/uitstalie/llm-plus/README.md:12`, `packages/llm/token-meter/README.md:12`, `packages/uitstalie/persona-card/README.md:12`, `packages/uitstalie/persona-card/src/provider.ts:283`.
- Settings sections and plugin-page slots: `packages/uitstalie/ui-memory/src/client/index.ts:56-57`, `packages/uitstalie/ui-dafeiyu/src/client/index.ts:68-69`, `packages/uitstalie/ui-personality/src/client/index.ts:115-116,134-135`, `packages/uitstalie/ui-models-dev/src/client/index.ts:122-124`, `packages/client/ui-plugin-manager/README.md:98,108,110`, `packages/client/ui-plugin-manager/src/client/slot-contract.ts:297-321`, `packages/settings/settings/README.md:12,33`.
- Provider links: `packages/uitstalie/dafeiyu/src/api.ts:864,884-885`, `packages/uitstalie/ui-dafeiyu/src/client/CapabilitiesSection.tsx:63,89-97`, `packages/uitstalie/memory/src/api.ts:271`.
- Built-in boundary: `packages/bundle/base/cordis.patch.uitstalie.yml:13-16,25-37,45-53`, `packages/bundle/base/cordis.patch.yml:476-477`, `packages/uitstalie/feature/src/feature.ts`; branch-marker count checked 2026-12-21: 163 files outside `packages/uitstalie/`.
- Workspace data and storage: `packages/uitstalie/workspace-tools/README.md:12,100,102,108,120`.
- Removal and cleanup behavior: `packages/boot/plugin-manager/README.md:48,70,211,213`, `packages/client/ui-plugin-manager/README.md:14,139`.

## 11. Implementation record

The FWK models stage is implemented without changing the decisions above. The bundle package is `@deepseek-ai/dsh-uitstalie-models` in `packages/uitstalie/models/`; its patch inserts the retained `models-dev`, `llm-plus`, and `ui-models-dev` packages and declares only the models.dev cache as bundle-owned cleanup data. The bundle has no self-developed dependency, so `dsh.bundle.requires` is not introduced in this stage. `scripts/build-plugin-packages.ts` packs the bundle with the three packages bundled inside and writes `apps/cli/plugin-packages/bundled-plugins.json` with `name`, `version`, `file`, `bytes`, `integrity`, and embedded display metadata; the `@deepseek-ai/dsh` package carries that directory as build output, and Desktop materializes it beside the runtime outside `node_modules`. `@deepseek-ai/dsh-bundled-plugins` validates the descriptor and integrity, resolves packaged tarballs or source workspace links, and installs the Web and Desktop default profile dependency with an upgrade marker; Headless, ACP, and SDK profiles do not receive it. The Plugins page lists the bundle in a built-in FWK section, claims installed entries for the standard bundle page, and opens the shared detail shell with Install for a missing entry; `ui-models-dev` registers its page in `plugins.bundle.config` keyed by the bundle name and no longer registers `settings.section`. `bundleUninstallPlan` and `removeBundle` provide the visible, default-kept cleanup plan and delete only selected plugin-owned paths or the profile-owned tarball copy. The remaining bundles, `dsh.bundle.requires`, workspace storage split, and common-view removal remain later stages.

Phase 1 bundle dependencies are implemented on top of the models stage. `DshBundleManifest.requires` accepts bundle package names, and app-boot rejects non-array, invalid, self, duplicate, and cyclic declarations while skipping a selected bundle whose requirement is missing, unselected, incompatible, or itself skipped. The plugin manager resolves the reachable requirement closure from packaged plugin artifacts, source links, the official catalog, and installation-provided bundles; it installs missing requirements with the existing registry and exact-version checks, restores `package.json` and `pnpm-lock.yaml` on closure failure before saving any selection, writes requirements before dependents, and reports `bundle-requires` diagnostics in `listBundles` and management failures. Disabling or removing a still-required bundle is refused with `required-by-bundle` and its dependents unless the caller explicitly requests a cascade; the Web confirmation lists dependents and requires the user's cascade choice, and `bundleUninstallPlan` lists enabled dependents and dependencies. Tests cover manifest validation, closure installation from tarballs and links, dependency-first order, rollback, refusal and cascade, diagnostics, enable/disable/remove, and the UI confirmation. The remaining bundles, workspace storage split, and common-view removal stay later stages.
