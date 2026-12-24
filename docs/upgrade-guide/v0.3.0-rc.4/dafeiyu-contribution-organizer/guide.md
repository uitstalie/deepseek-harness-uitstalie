---
kind: upgrade-guide
description: "The FWK core capability list and generic dafeiyu capability gate are removed; each feature is enabled by its own plugin row or settings, and legacy dafeiyu.capabilities configuration is ignored and reported."
---

# Generic contribution organizer and per-plugin switches

English | [中文](guide.zh.md)

## Change

The FWK core capability list and the `dafeiyu.capabilities.<id>.enabled` organizer gate are removed. `dafeiyu` now registers only generic contributions (prompt sections, tools, agent and turn hooks, disposal, and scope) with no feature list, feature metadata, or enable switch. The FWK core plugin page keeps only the `.dsh` rules browser and store settings.

Each feature is enabled and disabled by its own plugin row on the Plugins page or by its own plugin settings. The `memory`, `personality`, `persona-card`, `token-calculator`, `tool-dsh-store`, and `workspace-tools` rows register their generic contributions while the row is enabled, and their tools, prompt sections, and slash commands are withdrawn and restored with the row. The persona card remains off by default: its `persona-card.enabled` option defaults to `false` and is edited on that row's own settings page; the director note keeps its default behavior.

A read-only diagnostic is available as the agent `doctor` tool and the `/doctor` slash command, both reporting the same structured bundle, contribution, dependency, and stale-configuration health report. Both entries follow the FWK core bundle's enablement.

A legacy profile that still contains `dafeiyu.capabilities` starts normally. The organizer ignores the stale keys instead of applying them, logs one startup warning naming them, and exposes the key names to the doctor report as `legacy-capability-config`. The values are never read as switches or returned.

## Migration

1. Remove the `dafeiyu.capabilities` section from the profile's `cordis.patch.yml` (or any home or overlay patch that sets it). It no longer changes behavior and is only reported as stale configuration.
2. Enable or disable each feature with its plugin row on the Plugins page. Features without an independent switch follow their plugin row; the `token-calculator`, `tool-dsh-store`, and `workspace-tools` rows are on with their row and have no extra organizer switch.
3. If the persona card was previously enabled through `dafeiyu.capabilities.persona.enabled`, set the `enabled` option on the `persona-card` row's own settings page (or `persona-card.enabled: true` in the profile patch). Its shipped default remains off; the director note contribution stays default-on with the row.
4. Run `/doctor` or the `doctor` tool and confirm the report is healthy and no `legacy-capability-config` issue remains. The doctor never edits the profile; the user removes the stale key.
