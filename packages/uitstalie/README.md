---
description: "The uitstalie package group: branch-owned capabilities and plugins — instruction sources, the .dsh store, the multi-protocol LLM adapter and catalog, memory, personality, and their Web surfaces — for readers navigating the family."
kind: "package-group"
---

# uitstalie/ — branch-owned capability family

English | [中文](README.zh.md)

## Summary

`uitstalie` is the branch-owned package group: capabilities and plugins this branch adds to the upstream harness, not upstream product packages. The host side contributes an always-on instruction source, the `.dsh` store service and its model tools, a self-owned multi-protocol LLM adapter with the models.dev catalog, and an organizer that wires memory and personality onto root agents. The client side adds the models.dev settings section and a sidebar rules panel. Each package README owns its contract; the design records live under [goal/](../../goal/).

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

Each row names the package's contribution and the `ctx` key or surface it attaches to.

| Package | Role | ctx key or surface |
|---|---|---|
| [`agent-instructions-plus`](agent-instructions-plus/README.md) | Appends registered always-on context sources, starting with `.dsh/rules`, to the native instruction baseline | `ctx.agentContextSources` |
| [`dafeiyu`](dafeiyu/README.md) | Generic contribution organizer: registry, per-agent wiring including prompt variables, host-level neutral `name` fallback, turn dispatch, failure isolation, reload cleanup, and a read-only health snapshot; no feature gate or configuration | `ctx.dafeiyu` |
| [`doctor`](doctor/README.md) | Read-only diagnostic for the self-developed plugin bundles: shared structured health report behind the `doctor` tool and `/doctor` | `ctx.dafeiyu` contribution; `/doctor` command |
| [`fwk-core`](fwk-core/README.md) | Merged FWK core self-developed built-in plugin bundle: generic contribution organizer and prompt interface points, doctor diagnostic, and `.dsh` store, rules tools, rules sidebar entry, and store configuration | `dsh.bundle.patch` rows |
| [`refresh`](refresh/README.md) | FWK-owned workspace `refresh` tool over rules, skills, and terms: read-only scan, evidence-validated propose, archive-first conditional apply | `ctx.dafeiyu` contribution |
| [`refresh-core`](refresh-core/README.md) | Neutral refresh protocol kernel shared by FWK refresh and memory refresh_global: candidates, evidence verification, immutable archives and audits | plain library |
| [`feature`](feature/README.md) | Branch feature switches: one definition point carrying each addition's build-time and runtime layers | `ctx.feature` |
| [`home-backup`](home-backup/README.md) | Scheduled snapshots of sessions, storages, and profile configuration outside `$DSH_HOME`, with a retention window | host timers; no `ctx` key |
| [`home-backup-bundle`](home-backup-bundle/README.md) | FWK home backup self-developed built-in plugin bundle composing `home-backup` and requiring FWK core | `dsh.bundle.patch` rows |
| [`llm-plus`](llm-plus/README.md) | Self-owned multi-protocol LLM adapter with OAuth flows and live-configured routes | registers on `ctx.llm` |
| [`memory`](memory/README.md) | Global-only memory capability: fixed prompt section, the `memory_write`/`memory_forget`/`memory_search` tools, `$DSH_HOME/memory/GLOBAL.md` with its archive, and the legacy-file migration command | registers on `ctx.dafeiyu` |
| [`memory-bundle`](memory-bundle/README.md) | Dafeiyu memory self-developed built-in plugin bundle composing `memory` and `ui-memory` and requiring FWK core | `dsh.bundle.patch` rows |
| [`models-dev`](models-dev/README.md) | models.dev catalog service: startup fetch, disk-cache fallback, route defaults, and extra request params | `ctx.modelsDev` |
| [`models`](models/README.md) | FWK models self-developed built-in plugin bundle composing `models-dev`, `llm-plus`, and `ui-models-dev` as one removable plugin and requiring FWK core | `dsh.bundle.patch` rows |
| [`personality`](personality/README.md) | Personality capability provider: the global `PERSONALITY.md`, `OUTPUT_STYLE.yaml` and `WRITING_RULES.yaml`, three prompt sections, and the analyze/apply tools | registers on `ctx.dafeiyu` |
| [`persona-card`](persona-card/README.md) | Role-play character card format: pure `persona/v1` validator/renderer, safe Character Card V2/V3 JSON importer, and a per-session provider with `/persona` selection, a card-directory watcher, persona state, and a depth-0 `/director` note (not the deployment persona preset) | registers on `ctx.dafeiyu` |
| [`personality-bundle`](personality-bundle/README.md) | Dafeiyu personality self-developed built-in plugin bundle composing `personality`, `ui-personality`, and `persona-card` and requiring FWK core | `dsh.bundle.patch` rows |
| [`store-atom`](store-atom/README.md) | `.dsh` store atom: the `dshStore` base interface with project-root discovery, path confinement, namespace authoring checks for `rules`, `skills`, and `projects`, workspace rules discovery, and version-guarded reads and writes | `ctx.dshStore` |
| [`system-environment`](system-environment/README.md) | Host environment atom: platform facts, path spelling and comparison, environment lookup, and the user and Harness home directories | `ctx.systemEnvironment` |
| [`token-calculator`](token-calculator/README.md) | Offline DeepSeek V4 token calculator internal package: bundled byte-level BPE tokenizer, the `count_tokens` tool, and the `/tokens` command for budgeting prompts | registers on `ctx.dafeiyu` |
| [`token-calculator-bundle`](token-calculator-bundle/README.md) | FWK token calculator self-developed built-in plugin bundle composing `token-calculator` and requiring FWK core | `dsh.bundle.patch` rows |
| [`tool-dsh-store`](tool-dsh-store/README.md) | Model-facing `.dsh` domain tools (`manage_rules`, `manage_skills`, and `workspace_index`) and the read-only rules Remote over the store atom | `ctx.dshStore` consumer |
| [`tool-writing-lint`](tool-writing-lint/README.md) | Registers the `writing_lint` tool that runs the bundled writing checker and reads user writing rules through its own bundled reader | registers on `ctx.tools` |
| [`ui-dafeiyu`](ui-dafeiyu/README.md) | FWK core bundle page shell hosting the `.dsh` rules and store configuration section; no capability list or organizer switch | `plugins.bundle.config` |
| [`ui-memory`](ui-memory/README.md) | Memory plugin page that edits the provider's volatile window, retention, budget and summary-model fields | `plugins.bundle.config` |
| [`ui-personality`](ui-personality/README.md) | Personality bundle page with output-style, writing-rules, and persona-card tabs backed by the personality Remote namespace and configuration form | `plugins.bundle.config` |
| [`ui-models-dev`](ui-models-dev/README.md) | Bundle configuration page that browses the catalog and materializes chosen providers as `llm-plus` routes | `plugins.bundle.config` |
| [`ui-tool-dsh-store`](ui-tool-dsh-store/README.md) | `.dsh` settings, rules browser, and Web sidebar Rules entry for a workspace's `.dsh/rules` | `fwkCore.dsh` slot; workspace row menu |
| [`workspace-tools`](workspace-tools/README.md) | Workspace information toolset: sessions, dispatch tasks, messages, artifacts, project record documents, and the read-only super-only `read_inputs` advisor scoped to one registered workspace | registers on `ctx.dafeiyu` |
| [`workspace-bundle`](workspace-bundle/README.md) | FWK workspace self-developed built-in plugin bundle composing `workspace-tools` and requiring FWK core | `dsh.bundle.patch` rows |
| [`workspace-storage`](workspace-storage/README.md) | Built-in workspace storage component carrying the `workspace-route` backend, dual-write mirror, migration helpers, and active-work removal guard | `dsh-base` row; `storage` backend |
| [`writing-lint-bundle`](writing-lint-bundle/README.md) | FWK writing lint self-developed built-in plugin bundle composing `tool-writing-lint` and requiring FWK core | `dsh.bundle.patch` rows |

-----

<a id="related-documentation"></a>
## Related documentation

- [Memory capability design](../../goal/memory.md) — the forgetting window, `.dsh/memory` storage, summary tiers, and tools behind `dsh-memory`.
- [Role-play persona card design](../../goal/persona.md) — the assistant-side card format, safe CCv2/V3 import and the boundary against deployment personas.
- [Personality rewrite design](../../docs/design/dafeiyu-personality-plugin.md) — the global profile, output style, writing rules, and the analyze/apply tools behind `dsh-personality`.
- [Contribution organizer and doctor design](../../docs/design/v4.5/contribution-organizer-and-doctor.md) — the generic contribution interface, per-plugin switches, legacy configuration strategy, and the read-only doctor entries.
- [Rules and instruction sources](../../goal/rules.md) — how `.dsh/rules` reaches the model through the instruction seam.
- [.dsh directory plugin design](../../goal/dsh-dir-plugin.md) — the store interface, namespace checks, and domain tools behind `dsh-tool-dsh-store`.
- [LLM streaming subsystem](../../docs/subsystems/llm-streaming.md) — the message, request, and stream-chunk contract `llm-plus` implements and `models-dev` resolves routes for.
- [System-prompt subsystem](../../docs/subsystems/system-prompt.md) — the section and source assembly `agent-instructions-plus`, `memory`, and `personality` contribute to.

-----

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The group is mounted only by the branch patch layers (`packages/bundle/base/cordis.patch.uitstalie.yml` and `packages/bundle/web-app/cordis.patch.uitstalie.yml`). The packages are not published, so their APIs carry no upstream compatibility promise.

</details>
