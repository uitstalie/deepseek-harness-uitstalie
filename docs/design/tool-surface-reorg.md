# Tool surface re-organization: personality, JIRA retirement, and `.dsh` tools

English | [中文](tool-surface-reorg.zh.md)

## 1. Scope and result

This document covers the three tool groups that were re-arranged:

- the personality tools and their two global files;
- the JIRA product and the super-agent tools that existed only to run its claim/dispatch loop;
- the `.dsh` domain tools.

The JIRA product is removed in one step. No alias, phased removal, or compatibility layer exists. A rollback is a reinstall of the previous release; the deleted local ledger and dispatch history cannot be restored.

## 2. Retired JIRA surface

The JIRA model tools, the executor ledger tool, the claim/dispatch tools, the super-agent control and ledger tools, the three JIRA skills, the `/jira` command, the write guard, the awareness line, and the turn-end ledger settle are removed. The `packages/jira` package and the dispatch-core package are deleted. The Web app bundle no longer mounts the JIRA service, agent, or panel rows, and no longer ships the executor preset.

JIRA keeps only its cloud data repository: the cloudstore repository on GitHub, its content and history, kept as data, not connected to any tool or process, not a design capability, and needing no credentials or remote-access instructions. There is no JIRA endpoint, project, tenant, or timeout setting; the local ledger's path and audit settings were removed with the ledger.

The local JIRA ledger at `$DSH_HOME/jira` and the dispatch history under `.superagent` are deleted and cannot be restored; no model tool reads the deleted paths. The workspace task store starts fresh, with no import.

Who observes the removal: prompts, skills, and evaluation sets that expected the retired tools; profiles and patches that named the JIRA rows or the executor preset; the JIRA panel and CLI users, who lose their local data; and any stored Session whose transcript mentions the retired calls, which now returns `unknown tool`.

## 4. Personality

`personality_analyze` stays read-only and available to subagents. `personality_apply` is root-only and owns both global files: pass exactly one of `candidates` (the profile) or `writingRules` (the rules file), plus the literal `confirm: true`. The two files are not merged with global memory; they keep separate lifecycles, review flows, and prompt sections.

## 6. Final tool surface

| Namespace | Owner | Members |
|---|---|---|
| `memory_*` | Memory design | `memory_write`, `memory_forget`, `memory_search` |
| `personality_*` | This change | `personality_analyze`, `personality_apply` |
| `manage_rules`, `manage_skills`, `workspace_index` | This change | Domain tools enabled by default: rules and skills are confined to their own namespaces; `workspace_index` owns the generated global index, current-workspace structure, and `AGENTS.md` block |
| Retired | — | JIRA and super-agent tool groups, with no alias |

## 7. Risks and rollback

- The local JIRA ledger and dispatch history are deleted and unrecoverable. The cloud keeps only the cloudstore data repository, as data, not connected to any tool or process.
- The removal is one release with no phased path. Roll back by reinstalling the previous release; the deleted data does not return.
- A prompt or preset that still names a retired tool or JIRA row fails visibly: the tool call returns `unknown tool`, and a patch naming a removed row fails at load.
- The `.dsh` boundary is enforced by the store; an artifact path under `.dsh/memory` is refused rather than copied.

## 9. Verification

The implementation change records the executed gates: repository typecheck, the affected package tests (workspace tools, personality, memory, role visibility, composition), documentation sync, the config and plugin catalogs, package paths, upgrade guides, and bilingual pairing. The tool catalog of a rebuilt composition contains no retired name, and `packages/jira` no longer exists.
