# v4.5 design (placeholder)

English | [中文](README.zh.md)

> Status: optimization items pending evaluation/design; self-developed plugin externalization implemented | 2026-12-23 | Progressive disclosure, the deferred old-session first-open unload policy, the intent-check tools' necessity, and writing rules and retrieval as a standalone lint plugin, prompted by the v4 unload measurements (the original 01 document and data were deleted on 2026-12-20; see git history) and v4 gap decisions; no concrete design is decided, and none is implemented in the v4 round. 2026-12-20 user direction: v4.5 is the next major iteration target. 2026-12-21: the self-developed plugin externalization design is decided under Design evaluations. 2026-12-22: the five final confirmations and the last two placement decisions are recorded and the externalization plan is frozen with no open design question. 2026-12-23: a grouping addendum merges the former `uitstalie-fwk-core` and `uitstalie-dsh` into one FWK bundle under the working name `uitstalie-fwk-core`, at the bundle and plugin-page layer only, with internal packages kept separate and no separate `uitstalie-dsh` bundle, plugin page, or dependency edge. 2026-12-23: the user added the pending-review item “Atomic-action review of new plugin packages” to v4.5. 2026-12-23: the self-developed plugin externalization implementation is complete: all eight self-developed bundles are implemented, the workspace storage route and mirror are built in, and common-view is removed; the three optimization items remain pending evaluation or design; the atomic-action review was completed on 2026-12-24, see [Plugin atomic-action audit](plugin-atomic-action-audit.md).

> 2026-12-24: the user decided and the implementation shipped the generic contribution organizer and read-only doctor diagnostic: the capability list and generic capability gate are deleted, `dafeiyu` provides only the generic contribution interface, each feature's main switch lives in its owning plugin's own logic or settings, and doctor exposes the `doctor` tool and `/doctor` command over one read-only core. Audit report P1 item 1 is withdrawn, and later recommendations about the capability gate or its switches no longer apply. Design: [Contribution organizer and read-only doctor diagnostic](contribution-organizer-and-doctor.md).

> 2026-12-24: the user decided to add knowledge refresh and global memory refresh to V4.5 FWK: `refresh` would retire superseded knowledge only in the caller's own workspace and `refresh_global` only in global memory, each with read-only scan, propose of pending candidates, and explicit apply. This is design only and no implementation is authorized. Design draft: [Knowledge refresh and global memory refresh](knowledge-refresh-and-refresh-global.md).

> 2026-12-25: the user direction is to improve dispatch capability and big-picture awareness in dev. The design was updated per the user reply on 2026-12-25: open points a–f confirmed as recommended; g keeps the 2026-12-24 audit status per the user's “现状就挺好”. This is design only, no implementation is authorized, and implementation awaits authorization. Design draft: [Dispatch control and operating overview](dispatch-control-and-overview.md).

## Optimization items

Items deferred to v4.5 for evaluation. Recording an item here neither changes the v4 conclusions nor changes the current tool face.

### Old-session first-open unload policy

- Status: pending evaluation | 2026-12-19 | the current defaults, unload code and installed build stay unchanged.
- Question: whether the first batch should add a turn-age or tail cap, and whether its policy or default enabled scope should be adjusted.
- Measured evidence (2026-12-19, isolated replay of `session-ecc925ac`): one superAgent/`cordis` session with 1,027 closed old turns; 74 pending items / 219,278 tokens; the first batch selects 5 whole turns + 3 probe results = 8 items / 19,998 tokens, leaving 66 items / 199,280 tokens; projected context pressure falls 41%→39% (425,972→406,498), and the earliest rewrite is surface position 1, the `compact-checkpoint` summary left by the last manual compaction. No real model request was sent, and the original session was not modified.
- Estimates (not measured on a real request): the cached prefix is about 197,039 tokens, so the full-price resend tail of the next request immediately after unload would be about 209,459 tokens (51.5% of 406,498, about 300× the previous real `inputTokens=701`); reaching the 727,040 auto-compaction threshold is delayed by about 3.6–6.2 turns. The sample is one session with only 5 probe candidates, and real resend usage was not measured.
- Decision: 2026-12-19 user decision — "leave it as is for now; keep it for v4.5". Record "old-session first-open unload policy" as a v4.5 optimization item for evaluation; the v4 round does not process it further.
- Relation to v4: item 1 in the v4 gap review is no longer counted as an open high-priority v4 gap; v4 later closed M2 and M3, moved M4 here, dropped M5, and cancelled M6, so v4 now has high 0 / medium 0 / low 2 = 2 open items (low item 12, unverified items, is deferred to the final stage by the 2026-12-19 user decision). Current defaults, unload code and installed build are unchanged.

### Necessity of the intent-check tools

- Status: pending evaluation | 2026-12-19 | both tools stay mounted as they are; this round does not remove them.
- Question: whether `intent_check` and `intent_heuristic` are worth keeping, given their declaration cost and observed use.
- Measured evidence (2026-12-19): the super session had 77 turns and 404 tool calls with 1 `intent_check` call and 0 `intent_heuristic` calls; rereading the session log while writing this item showed 79 turns and 416 tool calls with the same two counts. `$DSH_HOME/data/agent-loop/intent-heuristics.json` does not exist, so there are no learned entries. The two declarations cost about 672 tokens — `intent_heuristic` 486 and `intent_check` 186 — about 7% of commander's ~9,040-token tool face (2026-12-20 bcc count; the earlier ~9,596 was before bcc).
- Coupling: apart from `intent_heuristic`'s own management actions, its entries are read only by `intent_check`. A future removal should remove the two tools as a pair and keep the static asking-discipline prompt section.
- Decision: 2026-12-19 user decision — keep the intent tools for now; record "necessity of the intent-check tools" as a v4.5 optimization item for evaluation and do not remove them in this round.
- Relation to v4: the current v4 gap counts are high 0 / medium 0 / low 2 = 2 open items (low item 12 deferred to the final stage); this item does not alter them. The high 1 / medium 6 / low 5 = 12 counts at the time this item was recorded are history: the medium tool-face item later closed, the high old-session item moved to v4.5, M2 and M3 closed, M4 moved to v4.5, M5 was dropped, and M6 was cancelled.

### Writing rules and retrieval as a standalone plugin

- Status: pending design | 2026-12-19 | the v4 writing-rules and retrieval remaining items move here; this round does not change `writing_lint` code.
- Decision: 2026-12-19 user decision — move the writing-rules and retrieval remaining items to v4.5 and make them a standalone plugin that provides the whole lint tool and its methods, without depending on any other plugin or component.
- Scope carried over: the `prompt_only` rules (English draft before translation, explain a codename on first use), the confirmation-record one-line ledger, a fixed reader-guidance segment, Chinese-oriented lint rules, `.doc`/`.pdf` conversion, and the absence of a runtime hard gate.
- Relation to v4: the item is no longer counted as an open v4 medium gap; v4 now has high 0 / medium 0 / low 2 = 2 open items (low item 12 deferred to the final stage).

## Design evaluations

### Self-developed plugins as installable bundles

- Status: frozen design | 2026-12-23 | Implementation complete: the models, merged FWK core, token-calculator, home-backup, memory, personality, writing-lint, and workspace bundles (eight self-developed bundles) are implemented; the workspace storage route and mirror are built in; common-view is removed; the design record changes no installed profile. The atomic-action review was completed on 2026-12-24; see [Plugin atomic-action audit](plugin-atomic-action-audit.md). The three optimization items remain pending evaluation or design. 2026-12-23 addendum: the former `uitstalie-fwk-core` and `uitstalie-dsh` merge into one FWK bundle under the working name `uitstalie-fwk-core`, at the bundle and plugin-page layer only, with internal packages kept separate; the last decisions remain the removal of `common-view` and merging `persona-card` into the personality plugin first.
- Direction: 2026-12-21 user decision — self-developed uitstalie plugins (personality, memory, dafeiyu, workspace-tools, and others) leave the built-in bundles and become ordinary installable and uninstallable plugins with settings on the plugin page; official built-in plugins stay unchanged.
- Decisions: 2026-12-21 user decisions cover a connector-style catalog install; default enablement with plugin dependencies; a split into FWK and 大肥鱼; retained built-in feature switches and source-changing parts; all settings on plugin pages; a displayed uninstall cleanup plan; case-by-case workspace-tools removal protection; versions that follow the DSH source without separate release; and `tool-writing-lint` as a standalone plugin. 2026-12-22 final confirmations regroup the packages into thematic plugins (models combines `llm-plus` and `models-dev`; `.dsh`, memory, personality, and workspace with super-agent packages grouped together; common-view and deletable items reviewed), package the plugins with the DSH source, make deletion visible with default keep and optional delete, accept `dsh.bundle.requires` with dependency-aware install, enable, disable, and remove, and limit default enablement to Web and Desktop profiles. The last two 2026-12-22 decisions remove `common-view` and merge `persona-card` into the personality plugin first. The 2026-12-23 addendum merges the former `uitstalie-fwk-core` (dafeiyu, ui-dafeiyu, system-environment) and the former `uitstalie-dsh` (store-atom, tool-dsh-store, ui-tool-dsh-store, agent-instructions-plus) into one FWK bundle under the working name `uitstalie-fwk-core`; the merge is only at the bundle and plugin-page layer, internal packages stay separate, and there is no separate `uitstalie-dsh` bundle, plugin page, or dependency edge.
- Document: [Self-developed plugins as installable bundles](uitstalie-plugin-externalization.md). The document records the final grouping, common-view and deletion evidence, DSH-source packaging and install/remove resolution, the dependency contract, cleanup, risks, and the phased plan.

### Generic contribution organizer and read-only doctor diagnostic

- Status: implemented | 2026-12-24 | User decision: delete the capability list and generic capability gate, move each feature's main switch to its owning plugin, and add the two shared-core read-only doctor entries.
- Decisions: `fwk/dafeiyu` accepts and wires only generic contributions (prompt sections, tools, agent and turn hooks, disposal, scope) and has no feature gate, feature configuration, display metadata, or concrete feature rule; the Plugins page plugin row is the only main enable entry; the persona default-off behavior is owned by the `persona-card` row's own `enabled` configuration and settings page while `director` keeps its default behavior; the FWK core page keeps only `.dsh` settings and rules browsing; the doctor core is assembled by FWK core and the `doctor` tool and `/doctor` command share one read-only structured report; legacy `dafeiyu.capabilities` configuration neither blocks startup nor takes effect, and the startup log and doctor report name the stale keys.
- Document: [Contribution organizer and read-only doctor diagnostic](contribution-organizer-and-doctor.md). Audit report P1 item 1 is marked withdrawn; other audit findings stay pending.

### Knowledge refresh and global memory refresh

- Status: design draft pending user review | 2026-12-24 | Design only; no implementation is authorized.
- Decisions: V4.5 FWK adds `refresh` beside the read-only doctor for the caller's own workspace and a separate `refresh_global` for `$DSH_HOME/memory`; cleanup first lists candidates and evidence read-only and writes only on explicit apply of selected candidates; no automatic cleanup or confirmation-card system is added. Provenance checks and conditional domain writes are designed for rules, skills, terms, and active global memory entries; archive-first retirement keeps manual recovery.
- Document: [Knowledge refresh and global memory refresh](knowledge-refresh-and-refresh-global.md). The draft records the proposed scope, evidence strength, tool protocol, open points for user confirmation, and the future implementation verification plan.

### Hide the Goal command and model tools

- Status: implemented | 2026-12-25 | Implemented in the local `cli-desktop` branch; no push or RPM installation.
- Decisions: the built-in `/goal` command and the model tools `get_goal`, `create_goal`, and `update_goal` are hidden by disabling their two plugin rows at every shipped composition mount point; the Goal service, `goal-round-driver`, GoalBar/UI, upstream code, packages, and existing Goal data remain unchanged. No profile edit is required, and the hide is a composition choice, not a permission rule over the Goal service or custom plugins.
- Document: [Hide the Goal command and model tools](hide-goal-command-and-tools.md). The document lists every command and tool exposure point, the affected profiles and presets, the row-disable mechanism, retained Goal behavior, risks, and the verification plan.

### Dispatch control and operating overview

- Status: design updated per the user reply on 2026-12-25 | 2026-12-25 | Open points a–f confirmed as recommended; g keeps the 2026-12-24 audit status; design only; implementation awaits authorization.
- Direction: the 2026-12-25 user instruction says dispatch capability and big-picture awareness have become poor and dev needs improvement.
- Scope: one dispatch-level write reservation per workspace root, a read-only overview across registered workspaces, and supervision discipline. The draft records the relationship to the per-call write lease, completion notices, memory scoping, the 2026-12-24 audit status, and the boundary from `.dsh` workspace indexes and workspace records; open points a–f are user-confirmed and g keeps the audit status.
- Document: [Dispatch control and operating overview](dispatch-control-and-overview.md). The draft records the problem and evidence, write reservation, operating overview, supervision discipline, open points, and future verification plan.

## Review items

Review items newly added to v4.5 by the user. The audit report records conclusions and evidence; recording the item and its findings does not change the current code, configuration, or frozen externalization decisions.

### Atomic-action review of new plugin packages

- Status: completed | 2026-12-24 | Source: an item the user newly added to v4.5.
- Report: [Plugin atomic-action audit](plugin-atomic-action-audit.md); the registration record is [Plugin atomic-action review](plugin-atomic-action-review.md). The report covers the action inventory, per-item verdicts, evidence, gaps, improvement directions, and priorities for the eight self-developed bundles; findings are not approved or fixed by being recorded.
