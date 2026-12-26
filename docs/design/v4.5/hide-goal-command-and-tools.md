# Hide the Goal command and model tools

English | [中文](hide-goal-command-and-tools.zh.md)

Status: implemented; in source and `origin/cli-desktop`; not included in the currently installed Windows build | 2026-12-25; status synced 2026-12-26 | Source: user decision to ban Goal, clarified to "hide the Goal command and tools only." No pending decision remains. The implementation changes bundle composition and tests only; this document records the resulting state and verification.

## User decisions

- Hide the built-in user command `/goal` and the model-facing tools `get_goal`, `create_goal`, and `update_goal`.
- Do not delete the Goal subsystem, do not remove `goal-round-driver`, and do not remove GoalBar or the other Goal UI.
- Keep upstream code, installed packages, generated references, and existing Goal data; do not migrate or rewrite them.
- The change modifies bundle composition and tests only; it does not edit a real profile, migrate or rewrite Goal data, or restart the GUI. The implementation is in source and `origin/cli-desktop`; the currently installed Windows build predates it and does not include this change. Building a local package from the implementation commit is a separate packaging step.

## Status and non-goals

The change applies to the shipped composition. It removes the two plugins' entry points from the built-in command catalog and the model tool registry by not loading the two plugin rows. It does not remove the Goal service, the `goal` projection, the `goals` Remote, or the `goal-round-driver`, and it is not an access-control rule against plugins, direct service calls, or manually edited profiles.

This change implements only the hiding mechanism and the affected composition. Removing the driver or the Goal UI, rewriting old Goal data, changing the Goal prompt, or changing the Goal service are outside this decision.

## Current exposure points

The inventory below describes the composition before the rows were disabled; the implementation result is stated in "Implemented edits" and "Behavior after hiding".

### Human command

`packages/goal/command-goal/src/index.ts` registers the command name `goal`, the definition id `@deepseek-ai/dsh-command-goal`, its description, and its handler through `ctx.commands.register`. The package has no configuration field. The command exists only while the plugin's `apply` runs; stopping the plugin removes the registration through the registry effect.

`packages/interaction/commands/src/index.ts` builds `list` and `find` from the effective registrations. Its `execute` resolves the parsed name and returns `undefined` when the name is absent, before it appends `command/run` or calls a handler. In Web and Desktop, `packages/client/ui-commands/src/client/service.ts` fills the slash menu from `remote.commands.list` and maps an `undefined` execution to the existing `unknown or malformed command` result. The SDK server reads `commands.list` through `queryCommand`; an absent descriptor leaves the input on the ordinary prompt path instead of executing a command. ACP and headless have no command-list or command-execute consumer in this repository, so their Goal exposure is the model tool face.

Some command presentation remains on purpose. `packages/interaction/commands/src/builtin.ts` keeps the `goal` identity and the `goal`/`目标` aliases for existing descriptors; `packages/client/ui-commands/src/client/presentation.ts` keeps the Goal icon, labels, and menu-section placement; `packages/client/ui-goal/src/client/goal-command-input.ts`, `packages/client/ui-goal/src/client/GoalCommandReference.tsx`, and `packages/client/ui-goal/src/client/user-text-rules.ts` render historical `/goal` command records and text. These paths do not create a command without a descriptor, so they can remain while the command is hidden.

### Model tools and prompt

`packages/goal/tool-goal/src/index.ts` registers `get_goal`, `create_goal`, and `update_goal` on `ctx.tools`, registers one `tool:goal` system-prompt section, and registers the host-only `goalToolTurn` projection. Its only configuration is `blockedAfterConsecutiveRounds`; it has no enable flag. If the row is disabled, `apply` never runs: the model receives no Goal tool schema, no Goal policy section, and no new `goalToolTurn` projection registration.

Sessions that already contain `goalToolTurn` checkpoints keep those rows. The projection registry retains a checkpoint row after its key is unregistered and refolds the log if the key registers again, as documented by `packages/session/session-projection/src/index.ts`. Existing `tool-goal` messages and Goal records likewise stay in the session log and render through the ordinary tool and context presentation; no migration is needed or proposed.

Before implementation, the `tool-defer` lists in the `cordis` presets of `dsh-web-app` and `dsh-sdk-preset` named `create_goal`, `update_goal`, and `get_goal`. The implementation removes those entries. The `update_goal` entry in the base `repeat-tool-reminder` exclusion list is inert after hiding and remains as optional cleanup.

### Documentation surfaces

The generated `docs/tool-catalog.md` and its Chinese pair list the three Goal tool schemas, and `docs/config-catalog.md` and its pair list the `tool-goal` configuration. Package READMEs for `packages/goal/tool-goal`, `command-goal`, and `goal-round-driver`, the Goal subsystem page, the glossary, and the extension cookbook also describe `/goal` and the model tools. These are package and composition references, not runtime discovery; keeping the packages means those references remain valid for a custom composition.

This implementation updates the v4.5 design record and its README entry. Package READMEs and generated tool and configuration catalogs remain package-level references for custom compositions and are not hand-edited.

### Composition and profiles

The current template lists are in `packages/util/official-bundles/src/bundles.ts`. The `desktop` profile uses the Web template through `APPLICATION_PROFILE_DEFAULTS`.

| Profile | Bundle layers | Goal rows before hiding |
|---|---|---|
| `web`, `desktop` | `dsh-base` + `dsh-web-app` (+ session search) | Host `goal`, `goal-round-driver`, and `ui-goal`; host `command-goal` and `tool-goal` are already disabled before presets; presets mount them where listed below. |
| `headless` | `dsh-base` + `dsh-headless` (+ session search) | `goal`, `goal-round-driver`, `command-goal`, and `tool-goal` from `dsh-base`. |
| `acp` | `dsh-base` + `dsh-acp-app` (+ session search) | The same four `dsh-base` rows. |
| `sdk` | `dsh-base` + `dsh-sdk-app` | The same four `dsh-base` rows. |
| `sdk-preset` | `dsh-base` + `dsh-sdk-app` + `dsh-sdk-preset` | The same two host rows are disabled by `dsh-sdk-preset`; its presets mount them where listed below. |
| `sdk-minimal`, `cua-mcp` | Their own bundles | Neither composition contains a Goal command or Goal tool row. |

The shipped presets in both `dsh-web-app` and `dsh-sdk-preset` use the same partition:

| Preset | `command-goal` / `tool-goal` rows | State before hiding |
|---|---|---|
| `cordis`, `standard`, `ptc` | Both are mounted in the preset's own `plugins` list. | Mounted and callable before hiding; now disabled by the implemented edits. |
| `allround` | Extends `cordis` and adds document tooling. | Inherited both before hiding; now inherits the disabled rows. |
| `actor`, `commander`, `reviewer`, `subagent-slim` | Both are named in `remove`. | Already hidden. |
| `chat`, `minimal` | Neither is mounted. | Already absent. |

The exact preset rows live under `packages/bundle/web-app/presets/` and the generated mirror `packages/bundle/sdk-preset/presets/`. `packages/bundle/web-app/cordis.patch.yml` disables the host `command-goal` and `tool-goal` rows so that preset agents own those rows; its `goal`, `goal-round-driver`, and `ui-goal` host rows stay mounted.

## Minimum hiding mechanism

### Evaluated choices

| Choice | Assessment |
|---|---|
| Disable rows in each existing profile patch | Covers only a top-level `dsh-base` row. The Web, Desktop, and `sdk-preset` mount points are inside each preset's `plugins` list; overriding a preset through a profile patch replaces its `config.plugins` by id and would require restating the whole upstream list. Existing profiles also differ, and new profiles would not receive the change. Not recommended as the mechanism. |
| Add an enable flag to `command-goal` and `tool-goal` | Adds code and configuration to two upstream packages, still loads both packages, and requires a flag at every mount point. `command-goal` currently has no configuration to extend. Not minimal. |
| Add a command/tool registry deny list | Introduces new cross-cutting behavior in the registries, affects custom plugins and commands, and goes beyond hiding two built-in rows. Not requested and not minimal. |
| Disable the two rows at every shipped composition mount point | Uses the existing Loader `disabled` row property in bundle and preset patches. No TypeScript change, no registry policy, and no profile rewrite; existing derived-preset `remove` references stay valid. Recommended. |

Removing the rows instead of disabling them is not recommended. Derived presets such as `actor` name `command-goal` and `tool-goal` in their `remove` list; deleting the inherited rows would make those preset declarations refer to missing ids. Keeping the rows with `disabled: true` also leaves the upstream plugin names visible for a deliberate future re-enable.

### Implemented edits

1. In `packages/bundle/base/cordis.patch.yml`, the implementation sets `disabled: true` on the `command-goal` and `tool-goal` rows. The `goal` and `goal-round-driver` rows stay active.
2. In `packages/bundle/web-app/presets/cordis.patch.yml`, `standard.patch.yml`, and `ptc.patch.yml`, the implementation sets `disabled: true` on both rows and repeats the same three edits in `packages/bundle/sdk-preset/presets/` so the Web and SDK preset faces stay equal. The existing `remove` lists in the derived presets and the disabled host rows are unchanged.
3. The implementation removes `create_goal`, `update_goal`, and `get_goal` from the `tool-defer` lists in `packages/bundle/web-app/presets/cordis.patch.yml` and `packages/bundle/sdk-preset/presets/cordis.patch.yml` and updates comments that describe the removed or disabled rows. The base repeat-reminder exclusion is optional cleanup.
4. `packages/goal/command-goal`, `packages/goal/tool-goal`, the Goal service, `goal-round-driver`, `packages/client/ui-goal`, the command identity map, historical command rendering, package manifests, generated tool/config catalogs, and all Goal data remain unchanged.

This is a bundle-patch configuration change; it does not add a new product configuration field or TypeScript registry behavior.

Goal-specific test fixtures in Web, headless, ACP, and SDK re-enable the two rows through explicit test-only overlays, so coverage of the retained Goal subsystem and GoalBar remains. Shipped composition tests assert the rows are absent. This is test-fixture scope, not a shipped profile change.

## Behavior after hiding

### Command and tools

With the two rows disabled, `ctx.commands.list` contains no `goal` descriptor and `find` returns no Goal command. A direct `execute` for `/goal` resolves to `undefined` and appends no `command/run`; the Web composer reports its existing unknown-command result, while the SDK leaves the text on the ordinary prompt path. Neither path can call the hidden handler or create a Goal. The retained `goal`/`目标` alias map has no descriptor to select, so it exposes nothing new.

The model tool list contains no `get_goal`, `create_goal`, or `update_goal` schema, the system prompt contains no `tool:goal` policy section, and a direct tool call cannot resolve those names. The model also receives no `goalToolTurn` projection; old checkpoint rows remain stored for a later re-enable.

### Goal service, driver, and GoalBar

The `goal` service, its durable events and projection, the `goals` Remote, `goal-round-driver`, and `ui-goal` remain unchanged. The GoalBar still displays an existing goal and its edit, pause, resume, and clear actions still call `remote.goals` directly; those actions are not the hidden command or tools. The bar does not create a goal; its source says creation belongs to the optional `/goal` command, so no built-in creation entry point remains after hiding.

The driver remains mounted as required by the user decision. A live goal that is already active and armed can therefore continue to receive automatic rounds, but the model has no Goal tool to mark it complete or blocked. The driver's retained round prompt still tells the model to read the current goal and follow the goal-tool policy. In Web and Desktop, a person can still pause, resume, edit, or clear the goal through the GoalBar. At the round limit, the driver records its existing `round-limit` blocker. On a later process start or session resume, the driver disarms an active goal and does not continue it automatically; a Web or Desktop person can resume it through the GoalBar, while headless, ACP, and SDK have no built-in resume entry point left.

Existing sessions keep their old `/goal` command records, `tool-goal` messages, and Goal state. The Goal command input renderer and generic tool/context rendering continue to display those records; no history is deleted or migrated. A plugin or direct `ctx.goals` or `remote.goals` caller can still create or change a Goal because the service is intentionally retained; hiding the command and tools is not a permission restriction on the Goal service.

### Limits of this hiding

This is a default-composition choice, not a security boundary. A person can re-enable a disabled row in a custom profile, and a custom plugin can mount `command-goal` or `tool-goal` directly. The names `goal`, `get_goal`, `create_goal`, and `update_goal` are not reserved, so another plugin could register the same names. The guarantee is limited to the shipped profiles and the rows listed above; it does not claim that the Goal capability is impossible to compose.

An upgrade that carries the changed bundle patches applies the disabled rows to existing shipped profiles without rewriting their profile files or Goal data. A profile that explicitly overrides these row ids keeps its own override; this design does not edit or replace it.

## Open points

No open decision is required to hide the two rows. The stale Goal guidance in the retained driver prompt and the ability of the GoalBar to keep mutating existing goals are direct consequences of keeping the driver and UI as the user requested. Changing either is a separate scope decision, not a hidden requirement of this design.

## Verification and recorded results

Implementation verification covers these checks; the recorded results follow.

- **Command absence:** for `web`, `desktop`, `headless`, `acp`, `sdk`, and `sdk-preset`, the effective command list has no `goal` descriptor; `goal` and `目标` do not resolve; direct `execute('/goal ...')` returns `undefined` and appends no `command/run`. The Web slash menu has no Goal row, and the SDK leaves `/goal` on the ordinary prompt path. A negative test covers a direct descriptor and alias lookup.
- **Tool absence:** a model request from every affected profile contains none of `get_goal`, `create_goal`, or `update_goal`; the request has no `tool:goal` prompt section; a direct call to each name fails resolution and writes no `goal/change`. The `tool-defer` lists and any tool-face snapshots no longer carry the three names.
- **Preset and profile coverage:** `dsh-web-app` and `dsh-sdk-preset` list the same disabled rows for `cordis`, `standard`, and `ptc`; `allround` inherits the disabled state; `actor`, `commander`, `reviewer`, and `subagent-slim` declarations still load because their `remove` ids exist. `sdk-minimal` and `cua-mcp` are unchanged. `packages/bundle/web-app/tests/presets.spec.ts` and the preset parity checks are updated to the new expected rows.
- **Retained Goal behavior:** the `goal`, `goal-round-driver`, and `ui-goal` rows still load. An existing Goal renders in the GoalBar; its edit, pause, resume, and clear actions work through `remote.goals`. A seeded old session containing a `/goal` command record, `tool-goal` messages, and a `goalToolTurn` checkpoint opens and renders without a missing-projection error; its data and checkpoint remain unchanged.
- **Driver boundary case:** with a live active and armed Goal, the driver still schedules a round; the model receives no Goal tools; the GoalBar can pause or clear; at the limit the driver records `round-limit`. Restart or resume leaves an active Goal disarmed, and Web or Desktop can resume it through the GoalBar. This test records the intended residual behavior of keeping the driver.
- **Scope limits:** a custom profile that manually mounts either package still exposes it; a custom command or tool can reuse the names. This is documented as a composition boundary and is not presented as a security guarantee.
- **Goal-specific fixtures:** the headless `goal-tools` snapshot, the ACP goal-round-driver snapshot, and the Web `/goal` tests use explicit test-only overlays that re-enable the two rows; GoalBar tests remain. `packages/sdk/server/tests/goal-parity.spec.ts` mount the packages manually and remain component coverage, not evidence that the shipped SDK profile exposes them.
- **Implementation verification:** the bundle composition tests pass (47), the shipped-profile exposure test passes (2), the headless and ACP Goal-specific tests pass (3), the Web Goal and composition tests pass, and the SDK Goal-specific snapshots pass. The refreshed SDK/ACP/session snapshot corpus passes 329 tests; `compaction-output-reserve` and `compaction-summary-headroom` fail the same way with the original `dsh-base` rows restored, so their two failures are pre-existing budget drift. The bilingual pairing passes; `test:docs` reports 19 passed and 3 pre-existing failures (concrete terms in the README, package README summaries, and a v4 commit-hash reference).
