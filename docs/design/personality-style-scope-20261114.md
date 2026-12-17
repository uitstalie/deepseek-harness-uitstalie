# Personality style scope and long-term library evaluation (2026-11-14)

English | [中文](personality-style-scope-20261114.zh.md)

Status: the implemented decisions are the explicit role, rendering by the preset's seat (10 §3.2: task seats are brief/off and render no profile 100 or output style 690 but keep writing rules 695; dialogue seats are full/full), independent ordinary/super style slots selected by the explicit `outputStyleLinks` role table (sharing the section name and order 690), and 100 rules / 240 characters / 32 KiB of enabled rule text with 20 resident. The first 2026-12-17 review decided to keep 40 resident and defer tiered retrieval (adding no retrieval tool); a later 2026-12-17 decision superseded the resident count with 20 core resident rules and made `writing_lint` report the further enabled rules as on-demand (still no retrieval tool). Localizing tool results and errors is not needed and will not be done, leaving model-visible text in English; the priority line is rendered; a global write takes effect immediately only for the calling agent, and other active agents pick it up when they are reassembled (no broadcast). The output-style and writing-rules settings pages are implemented in `ui-personality` over the version-guarded `remote.personality` namespace. The 702 extraction lapsed when 702 retired with JIRA (the former `jira-agent` package is deleted) and will not be implemented. The analysis below remains the evaluation record.

This document answers three product directions: agent-type gating, a long-term style library, and the boundary between section 690 and the former section 702 (702 is retired). It also records the version-conflict decision: #5 remains description-only.

## A. Quota for a long-term style library

### Current limits

`WRITING_RULES_MAX_RULES = 100`, `WRITING_RULES_MAX_TEXT_CHARS = 240`, `WRITING_RULES_RESIDENT_MAX = 20`, and `WRITING_RULES_MAX_TEXT_BYTES = 32 * 1024` (`packages/uitstalie/personality/src/writing-rules.ts`). For ASCII text the 100-rule cap binds first (about 24 KB of rule text); CJK text can hit the 32 KiB byte cap first. The current library is therefore a hard-rule list, not a long-term style library.

### Token-cost estimate

Assume one enabled rule renders as one resident line, roughly 240 characters, and the tokenizer counts 44 tokens for a 242-character sample. Token counts vary by language and wording; the table is an estimate, not a measurement of current user data.

| Rules | Rule characters | Approx. tokens | Share of a 128k context |
|---:|---:|---:|---:|
| 10 | 2,400 | 440 | 0.34% |
| 30 | 7,200 | 1,320 | 1.01% |
| 100 | 24,000 | 4,400 | 3.36% |
| 300 | 72,000 | 13,200 | 10.08% |

The 300-rule case consumes about a tenth of a 128k context before the conversation starts. That is why unlimited resident accumulation is not a good long-term design.

### Two directions

1. **Full resident + higher quota.** Simple: every enabled rule is injected on every request. The cost is exactly the table's linear growth. This is acceptable around 100 rules (about 3.4% of 128k at 240 characters each) and unattractive at 300.
2. **Tiered: small resident core + on-demand retrieval.** Keep a curated core resident (for example 20 rules, about 880 tokens, 0.69%), and make the rest searchable through an explicit lookup tool. The cost is a retrieval surface: the model may miss a rule, retrieval adds a tool call and latency, and the library needs stable ids/tags.

**Recommendation: tiered.** Set the hard storage ceiling at **100 rules / 240 characters per rule / 32 KiB total**, but keep only a core of about **20 rules** resident by default and retrieve the rest on demand. The 32 KiB byte cap still governs multilingual content; 100 Chinese rules can hit the byte ceiling before the rule count. Full resident remains a valid simple mode for a small library; 300 resident rules is not recommended.

The 2026-12-17 review decided to keep 40 resident for now, add no retrieval tool, and explicitly defer tiered retrieval until the rule library approaches 40 rules.

A later 2026-12-17 decision superseded the resident count: keep the first 20 enabled rules resident, add no retrieval tool, and report the further enabled rules as an on-demand block in the `writing_lint` report so the model can self-check while revising. The 40-resident decision above remains recorded as superseded history.

## B. Agent-type gating

### Current behavior

Section 690 is omitted for task seats by the preset's seat profile; dialogue seats get the section from the output-style slot their role links to. The explicit `outputStyleLinks` table (`packages/uitstalie/personality/src/links.ts`) binds each role to `ordinary` or `super`; the default maps `super` to `super` and `agent`/`subagent` to `ordinary`, an unknown role or slot fails at load, and the dispatch flag follows the selected slot rather than a role-name branch. A missing slot uses its own defaults and never falls back to the other file.

Role resolution now lives in `packages/core/agent/src/role.ts`: `agentRoleOf` returns `subagent` from durable lineage, otherwise the declared `agent`/`super` role, defaulting to `agent`. The Workspace record carries `role` (`packages/workspace/workspace/src/entity.ts:95-117`), `SessionController` resolves it by canonical cwd, and personality reads `agent.role` rather than inferring from cwd or tool presence. That separation is what distinguishes an ordinary root from the super agent.

**Current ordinary/super difference: one line.** Both use the same `OUTPUT_STYLE.yaml` and the same `renderOutputStyleSection`; the super agent gets `- Dispatch voice: terse.` while the ordinary agent gets no dispatch line. `Hard boundary:` and `Status reporting discipline:` currently reach **both**; that is the difference the product decisions below change.

### Decision update (2026-11-14): two independent slots

- Ordinary and super styles **may differ from the start**; do not hold either slot back to keep them identical. The super slot owns dispatch/reporting discipline; the ordinary slot stays clean.
- The two slots have independent sources, defaults, and write paths. A missing super file must not fall back to the ordinary file (and vice versa); the data layer already ships both files (`packages/uitstalie/personality/src/defaults.ts:46-53,76-77`), and `output-style.ts:160-161` selects the source by role.
- Both slots still use section name/order `personality:output-style` at 690, selected per agent. A separate order is needed only if the two texts must occupy different positions; that is not required for independent content.
- The 2026-12-16 10 §3.2 now renders by the preset's seat: `subagent-slim` is a task seat (brief/off) with no profile 100 or output style 690, keeping writing rules 695 and the `harness:seat-brief` at 100.

### Subagent tools: ban, no read-only variants

Current registration already excludes `personality_apply` for subagents: `packages/uitstalie/personality/src/api.ts` declares `personality_analyze` at `minRole: 'subagent'` and `personality_apply` at `minRole: 'agent'` and rejects subagents at runtime, enforced by the tool registry. A subagent therefore sees only `personality_analyze`; there is no read-only `personality_apply` variant. This already satisfies the “ban the tools” decision at the model-facing layer.

Options if implementation changes:

| Option | Cost | Effect |
|---|---|---|
| Registration filter only (current) | One predicate; already implemented | Tools are absent from the subagent's schema and cannot be called; zero runtime branch. |
| Runtime rejection only | Keep tools visible, reject in `execute` | Saves no context and gives a worse model experience; also exposes write tools to the model. Not recommended. |
| Both | Filter plus a root/role check inside `execute` | Defense in depth for direct service calls; adds code/tests, no context cost. Recommended only if direct non-registry calls are a real boundary. |

Do not add a read-only variant. The context saved for a subagent is the two tool definitions it does not receive: their descriptions total **765 characters ≈ 158 tokens** (240 + 525 characters; 43 + 115 tokens on the same sample). The parameter schemas add more; the exact saving is the whole definitions, not just descriptions. This saving already applies with the current filter.

### Proposed shape

- Subagent: omit section 690 entirely; keep the existing tool ban. Keep sections 100 and 695 unchanged unless a separate decision says subagents need no profile/writing rules at all.
- Ordinary root: one clean output-style slot.
- Super-agent root: a distinct output-style slot containing dispatch/reporting discipline.
- Do not infer the role from cwd, workspace title, presence of a retired tool name, or a preset name. Those are mutable/incidental and would make personality depend on JIRA internals. Add an explicit agent-role signal where the Session is created, or expose a small role service that both capabilities can consult. This is a design prerequisite, not an implementation detail to hide in a path comparison; the eventual landing point is `agent.options.role`.

A low-churn structure is to keep the section name/order `personality:output-style` at 690 and choose the source by role inside `sectionsFor`: subagent → no section; ordinary → `OUTPUT_STYLE.yaml`; super → a second store such as `SUPERAGENT_OUTPUT_STYLE.yaml`. This gives two slots without a new section number. If the two texts must have different positions in the assembled prompt, a separate order (for example 691) is the alternative, but it changes the order map and all order assertions.

### Future different content

The two slots are expected to diverge immediately. The super slot starts with the dispatch line and the status-reporting discipline; the ordinary slot starts clean. When they diverge further, only the source selection, each store's seed/default, and the role signal change. The section name and order can remain 690; subagent omission and the tool ban remain one branch each. Tests for rendering, section order, role selection, and prompt-source contents must cover both sources; the prompt reference document must show both.

## C. Section 702 boundary (retired)

702 (`superagent:dispatcher`) was deleted with the JIRA retirement and the former `jira-agent` package; JIRA keeps only the cloudstore data repository on GitHub, its content and history, as data, not connected to any tool or process. This section preserves the evaluation record of the time: the former 702 text had 31 lines, the table groups its slots/contract lines by their actual role, and the third column is the migration advice of the time, no longer the current design. “Output style” here means a rule about how the super agent itself reports or reasons to the person, not a rule about what a dispatched worker must produce.

| 702 line / first 20 chars | Classification | Migration impact at the time |
|---|---|---|
| L1 `You are the super ag` | Dispatch/role | Keep 702; moving it would change who the section describes. |
| L3 `The [superagent works` | Dispatch/context | Keep 702; depends on runtime workspace context. |
| L4 (the line that called the retired session-control tool) | Dispatch/safety | Historical; the tool was removed with JIRA. |
| L5 `A workspace brief has` | Dispatch | Keep 702; brief-source rule. |
| L7 `Brief slots (fill ev` | Dispatch template | Keep 702; moving it would split the brief contract. |
| L13 `Result contract:` | Dispatch contract | Keep 702; it describes the dispatched task's output, not the super agent's prose. |
| L14 `First line: status:` | Dispatch contract | Keep 702; coupled to result contract. |
| L15 `Last line: artifacts` | Dispatch contract | Keep 702; coupled to result contract. |
| L16 `No report or no arti` | Safety/dispatch | Keep 702; “not done” is a correctness rule. |
| L17 `Do not use interacti` | Safety | Keep 702; tool-policy constraint. |
| L18 `Do not require memor` | Safety | Keep 702; ACL/system constraint. |
| L19 `Make dimension-by-di` | **Output style** | Candidate for super style slot; `superagent-brief.test.ts` and the prompt reference assert it. Moving it changes which section carries the acceptance wording, not the behavior. |
| L21 `One brief carries one` | Dispatch | Keep 702; scope control. |
| L22 `Policies and organiz` | Safety | Keep 702; person-owned policy boundary. |
| L23 `Route deliberately, n` | Dispatch | Keep 702; Session routing. |
| L24 `While a Session runs` | Dispatch | Keep 702; delivery/interrupt semantics. |
| L25 `A [superagent monito` | Dispatch/safety | Keep 702; monitor/stop/abort semantics. |
| L26 `Reports are evidence:` | **Output style** | Candidate for super style slot; it governs how the super agent relays a report. The prompt reference records it; `superagent-brief.test.ts` does not assert this sentence. |
| L27 `Ask before you decide` | Safety | Keep 702; approval boundary. |
| L28 `Use subagent only for` | Dispatch | Keep 702; delegation policy. |
| L29 `When a file must be h` | Dispatch | Keep 702; handoff workflow. |
| L30 `Use superagent_permis` | Safety | Keep 702; permission semantics. |

### Merge versus keep separate

**Recommendation at the time (void): keep 702 mostly separate; extract only the two output-style rules (L19 and L26) into the super-agent style slot.** 702 was the dispatcher's role/brief/safety contract; most of it was not a style library. The two extracted rules are about how the super agent summarizes and compares, so they belong to the super style; after extraction, 702 should point to the style section rather than duplicate the wording. Do not merge the result contract, monitor semantics, permissions, or workspace role into the style library.

The planned step was a **partial merge**: a super-only style slot owns prose/reporting discipline, while 702 keeps dispatch workflow, role, and safety. 702 is deleted, so the plan was not implemented; the ordinary style library must not receive super-only discipline.

## D. Localization of tool results and errors

### Strings that need localization

| Source | Strings | Notes |
|---|---|---|
| `analyze.ts:164-174` | `Scanned …`, candidate line, `warning:` | Model-facing result text; evidence ids/seq must stay stable. |
| `apply.ts:96-100` | `Applied …`, rejected lines | Model-facing result; `applied`/`rejected` keys stay English. |
| `writing-tool.ts` | `personality_apply failed…`, success line, rule line, `Injected text:` | Model-facing result; `ok`, `action`, `rules` keys stay English. |
| `analyze.ts:143,181,188,222` | session-read warning, identity, `maxCandidates`, `recent.limit` | Error/degrade prose. |
| `apply.ts:68,70,77` | confirm, candidate count, evidence | Error prose; stable fields/ids unchanged. |
| `writing-rules.ts:122,256,259,339` | rule count/text/bytes | Error prose. |
| `global-store.ts:378,395,405,408,413,450` | identity, empty/blank text, char/body limits | Error prose; `kind`/`code` remain stable. |

The existing `.i18n.yaml` plus `verify-translation-pairing` mechanism is **documentation translation only**; it does not provide runtime strings. `displayReason` in `packages/core/tools/src/contracts.ts:379` is a localized UI/ask shape, not a general tool-result localization service. There is no server-side session locale in `AgentHeader` today.

### Where the language comes from

- **Recommended: an explicit personality language setting** (global personality config or Session metadata) selected once when the Session/agent is created. Stable, testable, and independent of UI chrome.
- Global config only: simple, but all Sessions share one language even when a person switches conversational language.
- Detect from the latest user message: no stable source, changes mid-turn, and is hard to test; not recommended as the primary mechanism.
- Do not reuse the browser/UI locale: it is a client concern and is not available to the server-side tool execution path.

### Model-visible consequence

These strings are tool **return values**, not UI copy. The model reads the rendered text and tends to continue in that language, so a Chinese result can steer a Chinese answer even when the system prompt is English. Localize the prose only; keep machine-stable keys, ids, codes, and status tokens English (`ok`, `action`, `applied`/`rejected`, `error.code`, dispatch `status: done|blocked|failed|unverified`, `task_id`, `artifacts`, `checks`). The JSON fields should stay language-neutral; only render/message text should vary. Tests must assert structure and tokens, not exact localized prose unless a locale is explicitly selected.

## E. Impact if implemented

| Area | Files / tests / docs | Rebuild/restart |
|---|---|---|
| Quota | `writing-rules.ts` constants; `writing-rules.spec` and prompt reference counts | Code change: yes |
| Tiered retrieval | new lookup tool/service, prompt vocabulary, tool tests; docs and prompt reference | Code change: yes |
| Agent gating | `personality/src/index.ts` (`sectionsFor`, `loadBundle`), `output-style.ts`/`defaults.ts`, a role signal in the Session metadata or role service; `provider.spec`, `output-style.spec`, section-order tests | Code change: yes |
| Two style slots | second global store path/seed; `index.ts` source selection; role-selection tests; README and prompt reference | Code change: yes |
| 702 extraction (retired) | The former `jira-agent` package is deleted; no extraction change remains | Code change: no |
| Localization | `analyze.ts`, `apply.ts`, `writing-tool.ts`, `writing-rules.ts`, `global-store.ts`; new locale source; result/error tests; prompt reference | Code change: yes |
| Documentation only | design/prompt docs; no runtime effect | No |

All code or prompt changes require a rebuild and restart of the running harness. Documentation-only changes do not.

## Non-goals and open decisions

- This round does not change quotas, split sections, add a role field, or add retrieval; 702 is retired, its text no longer exists, and nothing moves it.
- The ordinary and super slots are independent and may differ from the start; no read-only `personality_apply` variant is planned for subagents (child agents only read section 695 and cannot write).
- The super-agent role signal is an explicit prerequisite; cwd/title/tool-presence heuristics are rejected. The role is now decoupled from personality files by the explicit `outputStyleLinks` table (`links.ts`), whose default reproduces the earlier selection (`super` → `SUPERAGENT_OUTPUT_STYLE.yaml`, other roles → `OUTPUT_STYLE.yaml`); configuring an unknown role or slot fails at load.
- The version-conflict item remains description-only: writes retry once internally (`packages/uitstalie/personality/src/writing-tool.ts`), and when the retry still fails the tool description tells the model to call `list` for the latest state before retrying (`agent-tools.ts`).
- The 2026-12-17 review closed these open decisions: localization is not needed and will not be done, leaving model-visible text in English (a future global personality language setting would own it); 10 §3.2 makes subagents task seats with no profile 100 and writing rules 695 retained; the always-on core initially stayed at 40 resident with tiered retrieval deferred; the two slots share the section name and order 690. A later 2026-12-17 decision superseded the 40-resident core with 20 resident rules plus the on-demand block in the `writing_lint` report, still adding no retrieval tool, and added the settings pages in `ui-personality`.
