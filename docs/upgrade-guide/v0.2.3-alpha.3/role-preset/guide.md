---
kind: upgrade-guide
description: "An Agent's role now comes from the four-value preset role; the three-value agent.options.role stays as a fallback for this release."
---

# Agent role comes from the preset

English | [中文](guide.zh.md)

## Change

The role a preset represents was implicit: an Agent's role came from `agent.options.role` with the three values `super`, `agent`, and `subagent`, and presets declared none. An `@deepseek-ai/dsh-agent-preset` declaration now accepts `role` with four values — `super`, `actor`, `reviewer`, and `subagent-slim` — and the registry resolves an Agent's role from the preset it composes.

[`PresetDefinition.role`](../../../../packages/preset/agent-preset-registry/src/definition.ts) is published by the roster and by `resolve()`. [`presetRoleOf(agent)`](../../../../packages/preset/agent-preset-registry/src/index.ts) returns the declared role. Declarations without `role` fall back to the retired three-value vocabulary for this release: `super` stays `super`, `agent` maps to `actor`, `subagent` maps to `subagent-slim`, and an unbound child resolves to `subagent-slim` from durable lineage. `AgentRole`, `agentRoleOf`, `minRole`, and `ROLE_RANK` remain unchanged for this release and retire next release.

Affected: profile patches and preset files that declare presets, plugins that read `agent.role` or `AgentRoles`, and workspace records whose `role` supplied the Agent role.

## Migration

1. Add `role:` to each preset declaration you maintain in `$DSH_HOME/profiles/<profile>/cordis.patch.yml`, or in the preset file a bundle ships. Use `super`, `actor`, `reviewer`, or `subagent-slim`; an unknown value rejects the declaration as `agent-preset/invalid`.
2. Replace a legacy declaration that relied on `agent.options.role` with the preset `role`; keep `agent.options.role` only while a caller still needs the compatibility fallback.
3. In code, read [`ctx.agentPresets.presetRoleOf(agent)`](../../../../packages/preset/agent-preset-registry/README.md) instead of `agent.options.role`. `ctx.agents.roleOf(agent)` keeps the three-value answer for this release.
4. Confirm the edited preset appears in the preset roster with its role, and that an Agent composed from it reports that role; a preset without `role` still falls back as described above.
