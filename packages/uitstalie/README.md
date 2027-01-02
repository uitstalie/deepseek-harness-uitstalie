---
description: "The uitstalie packages provide contribution management, document checks, system environment facts, model catalogs, memory, personality, and their Web interfaces."
kind: "package-group"
---

# uitstalie/ — branch-owned capability family

English | [中文](README.zh.md)

## Summary

The `uitstalie` group adds branch-owned capabilities and plugin bundles around the native harness. FWK keeps the generic organizer, diagnostics, read-only refresh validation, the unified host-environment service, and the plugin catalog. Native `AGENTS.md` injection remains owned by [`dsh-agent-instructions`](../../packages/context/agent-instructions/README.md); FWK no longer adds a second rules store or instruction layer. Each remaining package README owns its contract; current design records live under [goal/](../../goal/).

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
| [`dafeiyu`](dafeiyu/README.md) | Generic contribution organizer: registry, per-agent wiring including prompt variables, host-level neutral `name` fallback, turn dispatch, failure isolation, reload cleanup, and a read-only health snapshot; no feature gate or configuration | `ctx.dafeiyu` |
| [`doctor`](doctor/README.md) | Read-only diagnostic for the self-developed plugin bundles: shared structured health report behind the `doctor` tool and `/doctor` | `ctx.dafeiyu` contribution; `/doctor` command |
| [`fwk-core`](fwk-core/README.md) | FWK built-in plugin bundle: generic contribution organizer, read-only doctor, read-only refresh validation, unified host-environment service, and plugin catalogs | `dsh.bundle.patch` rows |
| [`refresh`](refresh/README.md) | FWK-owned read-only `refresh` validation shell with `list`/`help` and item routing, plus the `project_overview` item with P1-P9 lint and link-target existence probes returning only `status`/`message` | `ctx.dafeiyu` contribution; `ctx.refresh` registration |
| [`refresh-core`](refresh-core/README.md) | Neutral refresh protocol kernel retained for memory refresh_global: candidates, evidence verification, immutable archives and audits | plain library |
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
| [`system-environment`](system-environment/README.md) | Unified host-environment source for platform facts, path spelling and comparison, environment lookup, home directories, and the local username used by `refresh_global` | `ctx.systemEnvironment` |
| [`token-calculator`](token-calculator/README.md) | Offline DeepSeek V4 token calculator internal package: bundled byte-level BPE tokenizer, the `count_tokens` tool, and the `/tokens` command for budgeting prompts | registers on `ctx.dafeiyu` |
| [`token-calculator-bundle`](token-calculator-bundle/README.md) | FWK token calculator self-developed built-in plugin bundle composing `token-calculator` and requiring FWK core | `dsh.bundle.patch` rows |
| [`tool-writing-lint`](tool-writing-lint/README.md) | Registers the `writing_lint` tool that runs the bundled writing checker and reads user writing rules through its own bundled reader | registers on `ctx.tools` |
| [`ui-dafeiyu`](ui-dafeiyu/README.md) | FWK and Dafeiyu plugin catalogs | `pluginSections`, `plugins.section.detail` |
| [`ui-memory`](ui-memory/README.md) | Memory plugin page that edits the provider's volatile window, retention, budget and summary-model fields | `plugins.bundle.config` |
| [`ui-personality`](ui-personality/README.md) | Personality bundle page with output-style, writing-rules, and persona-card tabs backed by the personality Remote namespace and configuration form | `plugins.bundle.config` |
| [`ui-models-dev`](ui-models-dev/README.md) | Bundle configuration page that browses the catalog and materializes chosen providers as `llm-plus` routes | `plugins.bundle.config` |
| [`writing-lint-bundle`](writing-lint-bundle/README.md) | FWK writing lint self-developed built-in plugin bundle composing `tool-writing-lint` and requiring FWK core | `dsh.bundle.patch` rows |

-----

<a id="related-documentation"></a>
## Related documentation

- [Memory capability design](../../goal/memory.md) — the forgetting window, `.dsh/memory` storage, summary tiers, and tools behind `dsh-memory`.
- [Role-play persona card design](../../goal/persona.md) — the assistant-side card format, safe CCv2/V3 import and the boundary against deployment personas.
- [Personality rewrite design](../../docs/design/dafeiyu-personality-plugin.md) — the global profile, output style, writing rules, and the analyze/apply tools behind `dsh-personality`.
- [Contribution organizer and doctor design](../../docs/design/v4.5/contribution-organizer-and-doctor.md) — the generic contribution interface, per-plugin switches, legacy configuration strategy, and the read-only doctor entries.
- [LLM streaming subsystem](../../docs/subsystems/llm-streaming.md) — the message, request, and stream-chunk contract `llm-plus` implements and `models-dev` resolves routes for.
- [System-prompt subsystem](../../docs/subsystems/system-prompt.md) — the native `AGENTS.md` instruction chain and the prompt sections contributed by `memory` and `personality`.

-----

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The group is mounted only by the branch patch layers (`packages/bundle/base/cordis.patch.uitstalie.yml` and `packages/bundle/web-app/cordis.patch.uitstalie.yml`). The packages are not published, so their APIs carry no upstream compatibility promise.

</details>
