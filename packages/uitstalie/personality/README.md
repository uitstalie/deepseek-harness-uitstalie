---
description: "Personality capability provider: the global PERSONALITY.md profile, OUTPUT_STYLE.yaml and WRITING_RULES.yaml, five stable prompt sections, and the read-only personality_analyze plus root-only personality_apply tool that owns both global personality files."
kind: "package-reference"
---

# @deepseek-ai/dsh-personality

English | [中文](README.zh.md)

## Summary

`dsh-personality` gives every agent a stable, user-owned profile in the harness home. It reads four global files (`PERSONALITY.md`, `OUTPUT_STYLE.yaml`, `SUPERAGENT_OUTPUT_STYLE.yaml`, `WRITING_RULES.yaml`) and registers five stable prompt sections whose seat-dependent text is evaluated on every assembly from the live Session preset projection: the profile and linked output style for a dialogue seat, the seat brief for a task seat, and the working discipline and enabled writing rules for both. `personality_analyze` issues evidence-backed candidates under opaque server-owned tokens without writing; `personality_apply(candidates)` only prepares or reads a pending proposal, and a real user must confirm it with `/personality approve <proposalId>`. `personality_apply(writingRules)` keeps its rule actions and literal `confirm: true`. The personality bundle mounts this provider with `ui-personality` and `persona-card`; its page hosts output style, writing rules, persona-card configuration, and persona card import/delete.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Mount the provider through the `@deepseek-ai/dsh-uitstalie-personality` bundle, whose patch inserts `persona-card`, `personality`, and `ui-personality` after the required `@deepseek-ai/dsh-uitstalie-fwk-core` bundle supplies `dafeiyu` and `systemEnvironment`. The host provides the native `fs` service. The bundle manifest declares `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`; the provider row itself is:

```yaml
- id: personality
  name: '@deepseek-ai/dsh-personality'
```

The provider's configuration is `name`, the identity subject interpolated as `{{name}}` (default `大肥鱼`), and `outputStyleLinks`, an explicit role → slot table; omitted roles keep the defaults (super → super slot; agent and subagent → ordinary slot), and an unknown role or slot fails at load. Every other cap and path is fixed by the design. A seat is read on every assembly through `currentPresetId(ctx, session)`: the live agent-preset registry projection is authoritative when mounted, and the creation-time Session header is used only when no registry is mounted. The profiles are: `commander`, `cordis`, `allround`, and `chat` are dialogue seats (full profile, full output style); `actor`, `reviewer`, `subagent-slim`, `minimal`, `standard`, and `ptc` are task seats (two-line identity, no profile or output style); an unregistered or absent preset falls back to the dialogue `general-purpose` seat, and a subagent without a recorded preset is a task seat. It is a hard composition dependency on `ctx.dafeiyu` (the organizer), `ctx.fs` (global document I/O and legacy backup move), `ctx.systemEnvironment` (Harness home and path rules), `ctx.sessionQuery` (analysis), and `ctx.systemPrompt` (section orders); the `name` variable is contributed through the organizer's `promptVariables` interface point in each agent scope, and the organizer's neutral `name` fallback covers periods when this capability is disabled, unloaded, or reloading. The organized contribution is `scope: 'all'`, so every agent is wired; a subagent receives the task-seat identity, the working discipline, the writing rules, and `personality_analyze`, but no output style and not `personality_apply`. Dialogue roots receive 690 from the slot their role links to: by default ordinary roots read `OUTPUT_STYLE.yaml` and super roots read `SUPERAGENT_OUTPUT_STYLE.yaml`. The two slots stay independent; a missing slot uses its own defaults and never falls back to the other file.

All data lives under `<DSH_HOME>/personality/`, where `$DSH_HOME` defaults to `~/.dsh`:

| Path | Purpose | Who writes it |
|---|---|---|
| `PERSONALITY.md` | understanding / preference / style / identity / character / value / opinion entries (identity is manual-only) | a user-confirmed proposal via `/personality approve <id>`, or a person |
| `OUTPUT_STYLE.yaml` | ordinary root style: tone, length, conclusion, lists, dispatch voice | A person, or the output-style settings page (version-guarded) |
| `SUPERAGENT_OUTPUT_STYLE.yaml` | super-root style (independent slot) | A person, or the output-style settings page (version-guarded) |
| `WRITING_RULES.yaml` | enabled writing constraints | `personality_apply` with `writingRules` after confirmation, a person, or the writing-rules settings page |
| `legacy/PERSONALITY.<YYYYMMDDTHHMMSSZ>.md` | read-only backup of the pre-rewrite profile | The first activation, once |

On first activation the provider moves a pre-rewrite `PERSONALITY.md` into `legacy/`, then creates `OUTPUT_STYLE.yaml` and `SUPERAGENT_OUTPUT_STYLE.yaml` with the neutral defaults and an empty `WRITING_RULES.yaml`. It never seeds or creates `PERSONALITY.md`: a missing profile reads as empty, and the first confirmed apply creates it. A workspace `.dsh/memory/PERSONALITY.md` is never read or written; finding one logs one warning per workspace.

## Understand the implementation

`src/index.ts` is the function plugin: it exports `name`, `inject`, `Config`, and `apply`. While its plugin row is enabled it registers exactly one generic contribution with `id: 'personality'`; the contribution supplies the `name` prompt variable through the organizer's `promptVariables` interface point in each agent scope, wires the seat-selected prompt sections plus the two tools through the organizer's `tools` filter, and the row mounts the settings Remote namespace. The registration has no capability-list metadata, display fields, or enable gate; unloading the row withdraws the contribution, tools, sections, and scoped name variable, the organizer's neutral `name` fallback keeps preset templates assembling, and loading it again restores the configured or default name on live agents as well as new ones. The default identity subject comes from the native `@deepseek-ai/dsh-system-prompt` package's `DEFAULT_AGENT_NAME`; the SDK preset bundle registers its own provider from that constant.

- `src/global-store.ts` owns `PERSONALITY.md`: a YAML frontmatter with `version`, `updatedAt`, and an `entries` sequence, followed by no body. Entry ids are `<kind>.<lower-kebab-name>`; `understanding`, `preference`, `style`, `identity`, `character`, `value`, and `opinion` are accepted. One entry is at most 400 characters and the serialized document at most 32 KiB. Reads and version-guarded writes use the shared `dsh-refresh-core` document functions with `scope: 'global'`; writes use `expected: version`, retry once on `FS_STALE_VERSION`, and refuse to overwrite when the retry also conflicts. Identity entries can only be written by a person; the tool path rejects them.
- `src/global-store.ts` also owns the legacy backup: it moves the old file with `ctx.fs.moveFile`, falls back to read → create-if-absent → hash compare → delete when the backend cannot move, and reports a collision or a differing leftover on the next startup without overwriting either file. A failed migration keeps the capability unavailable and blocks writes.
- `src/links.ts` holds the default role → output-style slot table, resolves partial `outputStyleLinks` overrides, and selects the slot for an agent role. Unknown roles or slots throw `PersonalityLinkError` when the plugin loads; the role keeps its code-level permission and tool meaning and is never compared against a file name.
- `src/output-style.ts` reads one slot (`OUTPUT_STYLE.yaml` or `SUPERAGENT_OUTPUT_STYLE.yaml`) and renders the style-only section as two halves: the user fields (`tone`, `length`, `leadWithConclusion`, `lists`, and the super-slot `dispatchVoice`) decide how a reply sounds, then the fixed `Write for the reader` paragraph decides whether a person can understand it, then any concrete style entries. The `dispatchVoice` line and the linked super slot follow the selected slot, not a role-name branch. Unknown enums are rejected; the paragraph is not a configuration field and no YAML value removes it. The safety boundary and status rules are no longer part of the section. `src/seat.ts` holds `SEAT_PROFILES` and the two-line brief. `src/profile-prompt.ts` renders the four profile groups. `src/working-discipline.ts` holds the fixed status, object, intent, and record discipline registered for every seat. `src/writing-rules.ts` reads and writes `WRITING_RULES.yaml` through the shared document functions, enforces 100 rules and 32 KiB of enabled rule text; only the first 20 enabled rules are resident in the prompt, with `More specific rules take priority.` before them when any are enabled and an omission line when more exist, mutates the document for CRUD callers, and renders the enabled rules sorted by `order` then id. Every reader treats a missing file as empty; a present but malformed file logs at error level and renders an explicit unavailable statement in its section instead of falling back to defaults.
- `src/remote.ts` is the controlled `remote.personality` namespace for the settings pages: it reads both output-style slots and `WRITING_RULES.yaml`, saves one slot or applies one writing-rule action through the shared document version guard, rejects unknown slots, invalid fields, corrupt files, and stale versions explicitly, and returns the resident/on-demand split, server-owned limits, and prompt preview with every rules view. It accepts slot names and action payloads only, never paths.
- `src/analyze.ts` reads session records through `ctx.sessionQuery`: the current session, one named session, or the most recent 1–20 sessions. It groups recurring evidence into candidates with at least one exact excerpt and seq, an occurrence count, and `high` or `medium` confidence. It writes nothing.
- `src/proposals.ts` stores each analysis snapshot bound to the local `owner`, the calling session, the analysis scope, caller cwd, and the full candidate content, and returns opaque `pc_*` tokens instead of content hashes. `personality_apply` accepts only those tokens: `prepare` freezes one pending `pp_*` proposal and consumes the tokens, while `status` returns only proposals owned by the same user and session. Candidate tokens and proposals expire after 30 and 15 minutes; the store is process-local, so a restart invalidates every token and proposal.
- `src/apply.ts` and `src/commands.ts` own the user confirmation. Only `/personality approve <id>` in the owning session records an approval `{ channel: 'slash-command', userId, sessionId, proposalId, digest, version: 1, approvedAt }`; `/personality reject` and `/personality cancel` record a refusal without writing. Before the single guarded write the host re-verifies every excerpt against the current session log: session scope, user-authored `user/message`, exact seq, turn, and exact quote. Identity, forged or used tokens, cross-session use, expiry, digest mismatch, and evidence drift fail before any write. The batch is all-or-nothing in one `replaceIfVersion`/`createIfAbsent` write through `applyPersonalityEntryBatch`; there is no stale retry, so concurrent modifications produce one winner and an explicit stale conflict, and a failed batch records a receipt with nothing written. `upsertGlobalPersonalityEntry` and `applyPersonalityEntryBatch` remain independent document operations.
- `src/agent-tools.ts` defines both model-facing tools. `personality_apply` accepts exactly one of `candidates` (an object with `action: 'prepare' | 'status'`; model-supplied booleans or re-filled `kind`/`name`/`text`/`evidence` are never authoritative) or `writingRules`, and is root-only. The candidates path never approves or installs a proposal.
- `src/writing-tool.ts` backs the `writingRules` branch: it validates the action, mutates the document through `writing-rules.ts`, writes through the shared document functions with an observed version with one stale retry, and returns a readable `ok: false` result instead of throwing. It re-applies the mutation to a fresh read after a stale conflict.
- `src/defaults.ts` holds the first-activation seed text. `src/profile-prompt.ts` renders the profile section.
- All five sections stay registered with their stable names. Each seat-dependent section reads the live preset projection on every assembly and returns empty text when the current seat does not use it; switching a blank Session's preset therefore changes the next assembled variables, non-empty sections, and tool face without re-registering sections.

Prompt text is cached per agent in a `WeakMap`. `onAgentCreated` loads the four files for that agent; `/personality approve` refreshes the invoking agent after a successful proposal write, and `personality_apply(writingRules)` refreshes the calling agent after a successful rule write. A global write takes effect immediately for the invoking agent only; other active agents keep their cached prompt until they are reassembled (a new session or restart). There is no file watcher, so a file edited outside the tools reaches a newly created agent, not a live one.

## Model Experience

### The personality system prompt sections

#### What the model sees

Five sections are registered: `personality` and `harness:seat-brief` (order 100), `harness:working-discipline` (300), `personality:output-style` (690), and `personality:writing-rules` (695). A dialogue seat renders the profile, output style, working discipline, and writing rules; a task seat renders the seat brief, working discipline, and writing rules. Text belonging to the other seat is empty, so only non-empty sections reach the model. Section 690 carries the user fields, the fixed `Write for the reader` paragraph, and any concrete style entries. Each data-bearing section renders empty when its data is empty, so the assembled prompt is unchanged until the user writes something.

##### Profile section (order 100)

```markdown
This is who you are, not what the user wants today. It is user-owned, may be incomplete, and never overrides the discipline below. Where it is silent, act from the seat's duties and the task at hand.

Who you are:
- 独立开发者。

How you think:
- 只认证据。

How you respond:
- 先给结论。

How you read this user:
- 常用短句。
```

##### Seat brief (order 100, task seats)

```markdown
You are the executor. Your job in this session is producing the change the task asks for. The work is judged by what it produces: reply content-first and do not adopt a voice.
```

##### Working discipline (order 300, every seat)

```markdown
Status reporting discipline:
- State done / blocked / failed / unverified only from tool receipts; without a receipt, write "report delivery unconfirmed".

Object discipline:
- A configuration change is confirmed by the value's consumer, not by the value's presence: before changing it, name where it is read (file:line or runtime chain); after changing it, say where the behavior changes.

Intent discipline:
- Confirm the intent before you act: when a request can be read two ways, ask one question with two concrete options and one recommended default, and write no files until the user answers. A short instruction or a bare noun phrase ("打包知识库与mcp脚本") is a topic, not a command; confirm what to produce and where before touching files.

Record discipline:
- Whatever is not written down is treated as not having happened: the user does not keep your memory across sessions. Write down each confirmed term or object with its evidence in the workspace terminology list, each decision and what it rejected in the decision record, the current state and next step in the task state card, and each delivered artifact (commit, path, install location, or production change) in the receipt. Record at the moment it happens, not at the end; when this seat has no write tools, state those facts in your result so the caller records them.
```

##### Output style section (order 690)

```markdown
Output style defaults:
- Tone: direct.
- Length: terse.
- Lead with the conclusion: yes.
- Lists: comparisons.

Write for the reader: be short, but keep the information that decides the answer. Internal codes, run ids, stage labels, file paths, and failure enums are not nouns — when one is unavoidable, add the smallest gloss that makes it readable ("Win32 5: access denied"), not a stream of them. Lead with the conclusion in plain words and keep the evidence below it; a reply to another agent may stay compressed, a reply to a person may not.
```

##### Writing rules section (order 695)

```markdown
More specific rules take priority.
- 面向人的正文不用 em dash；代码、路径、引用原文除外。
```

#### Token effect

A fixed cost on every request: a short preamble per non-empty section plus one line per entry or rule. The profile is capped at 32 KiB; writing rules allow 100 rules and 32 KiB of enabled rule text, but only the first 20 enabled rules are resident. Ids, timestamps, and document versions are never rendered.

#### KV Cache effect

Prefix-stable until the underlying file changes. The preamble and heading order are constants; a profile write, a hand-edited `OUTPUT_STYLE.yaml`, or a rules edit invalidates the cached prefix from that section onward. Edits are rare, so the cache cost is accepted.

### The `personality_analyze` tool

#### What the model sees

One tool on every agent. Its required `scope` is `{ kind: 'current' }`, `{ kind: 'session', sessionId }`, or `{ kind: 'recent', limit }`; optional `kinds` filters the entry classes and `maxCandidates` caps the result at 20. The result carries `candidates`, `sessionsScanned`, `truncated`, and `warnings`; every candidate carries a server-issued opaque `candidateId` and names a session id, a positive event seq, and an exact excerpt. The tool description says it is read-only and must be used only when the user asks. Issuing tokens writes no personality file.

#### Token effect

The tool schema is a fixed cost; a call returns candidates and evidence, not the session records or the profile. Results are bounded by `maxCandidates` and by the 20-session scan limit.

#### KV Cache effect

Prefix-stable while the tool definition is unchanged. Analysis never writes a file, so a call never changes the prompt or invalidates the cached prefix.

### The `personality_apply` tool

#### What the model sees

A root agent additionally gets this tool. Pass exactly one payload: `candidates` (an object `{ action: 'prepare', candidateIds: [1–20 distinct server tokens from personality_analyze] }` or `{ action: 'status', proposalId }`; `prepare` freezes a pending proposal and returns its digest, exact candidate snapshot, expiry, and the `/personality show|approve|reject <proposalId>` commands, while `status` returns the state, approval record, and receipt; `confirm` and hand-written candidate fields are ignored or rejected and never authorize a write; identity candidates are refused; a proposal is applied only after the owning user runs `/personality approve` or an approved persona UI surface commits it) or `writingRules` (one `WRITING_RULES.yaml` action, where `action` is `list`, `add`, `update`, `remove`, `enable`, `disable`, or `preview`; `id` selects a rule for update, remove, enable, and disable; `text` of 1–240 characters is required for add and update; `order` and `enabled` are optional; and `add` derives a lower-kebab id from the text when none is given and appends `-2`, `-3` on collision; its `writingRules` result reports `ok`, the current rules with id, text, enabled state, and order, the file path, and the store version; `preview` also returns the injected text; failures set `ok: false` and a readable `error`, while `applied` and `rejected` stay empty, the path is the writing-rules path, and revision is 0). The `writingRules` path still requires the literal `confirm: true`; passing both payloads, neither payload, or a non-literal `confirm` for rules returns a readable refusal without writing. A writing-rules change is global: it takes effect immediately for the calling agent, and other active agents pick it up when they are reassembled; a stale write retries once internally, and the tool description tells the model to call `list` for the latest state before retrying when the retry still fails as stale.

#### Token effect

The tool schema is a fixed cost, plus one short result line per applied or rejected candidate, or one line per rule for a writing-rules result. The tool never returns the profile body. The 100-rule count, 240-character text, and 32 KiB enabled-text limits keep both the rules file and section 695 bounded; only the first 20 enabled rules are injected.

#### KV Cache effect

Prefix-stable while the definition and both files are unchanged. A successful profile write changes section 100, and a successful writing-rules write changes section 695, so the following request invalidates the prefix from that section onward; a refused call, `list`, and `preview` write nothing.

## Known Limitations and Deferred Work

- **One global profile, no workspace scope** — workspace-specific preferences cannot override the global file; the current turn's instructions are the only workspace-level adjustment. This is the accepted cost of the rewrite.
- **External edits reach only new agents** — there is no watcher. A hand edit to any of the four files is visible to an agent created afterwards, not to a live conversation; one `personality_apply` write refreshes only the calling agent, and other active agents pick it up when they are reassembled.
- **No history and no revert** — the runtime never reads, writes, or reuses `PERSONALITY.history.jsonl`. The old file stays in place as historical evidence, but there is no diff or revert command.
- **Analysis is heuristic and bounded** — a one-off task can look like a preference, so weak evidence is reported as `medium` and the user must confirm before applying. A `recent` scan reads at most 20 sessions.
- **Confirmation is a user command** — `PERSONALITY.md` candidate proposals are approved only through `/personality approve <id>` in the owning session; there is no personality candidate UI panel. Pending proposals and approval receipts live in process memory (no durable queue), so a restart requires a new analysis. Output-style and writing-rules have panels on the personality bundle page in `ui-personality`; a corrupt file is shown as an error there and refused for writing until repaired.
- **A malformed file reports its section as unavailable** — a parse failure or an oversized hand-edited body logs an error and renders an explicit unavailable statement in that section until the file is repaired or removed; it does not fall back to defaults.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is non-authoritative working context: open questions and directions that are not decided. Shipped behavior and accepted rationale live in the sections above, in the [design record](../../../docs/design/dafeiyu-personality-plugin.md), and in the [upgrade guide](../../../docs/upgrade-guide/v0.2.2-rc.2/personality-rewrite/guide.md).

- **Whether child agents should get a read-only rules tool** — today they read section 695 only; a `list`/`preview` tool for children would avoid a round trip but is not part of the decided root-only write boundary.
- **Link table granularity** — links bind each Agent role to one of the two slots; binding more than two output-style files or per-workspace slots is not part of the current design.
- **Whether to add a watcher back** — a watcher complicates lifecycle and the prompt cache invalidation contract; the current design accepts new-agent-only refresh.
- **Whether the legacy migration fallback is needed on every backend** — the move path is preferred, and the copy path runs only when the backend cannot move a file.

</details>
