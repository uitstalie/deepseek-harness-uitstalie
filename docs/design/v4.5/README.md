# v4.5 design (placeholder)

English | [中文](README.zh.md)

> Status: pending design | 2026-12-19 | Progressive disclosure and the deferred old-session first-open unload policy, prompted by the v4 01 unload measurements; no concrete design is decided, and neither is implemented in the v4 round.

## Optimization items

Items deferred to v4.5 for evaluation. Recording an item here neither changes the v4 conclusions nor changes the current tool face.

### Old-session first-open unload policy

- Status: pending evaluation | 2026-12-19 | the current defaults, unload code and installed build stay unchanged.
- Question: whether the first batch should add a turn-age or tail cap, and whether its policy or default enabled scope should be adjusted.
- Measured evidence (2026-12-19, isolated replay of `session-ecc925ac`, commit `bb7fbc682d`): one superAgent/`cordis` session with 1,027 closed old turns; 74 pending items / 219,278 tokens; the first batch selects 5 whole turns + 3 probe results = 8 items / 19,998 tokens, leaving 66 items / 199,280 tokens; projected context pressure falls 41%→39% (425,972→406,498), and the earliest rewrite is surface position 1, the `compact-checkpoint` summary left by the last manual compaction. No real model request was sent, and the original session was not modified.
- Estimates (not measured on a real request): the cached prefix is about 197,039 tokens, so the full-price resend tail of the next request immediately after unload would be about 209,459 tokens (51.5% of 406,498, about 300× the previous real `inputTokens=701`); reaching the 727,040 auto-compaction threshold is delayed by about 3.6–6.2 turns. The sample is one session with only 5 probe candidates, and real resend usage was not measured.
- Decision: 2026-12-19 user decision — "leave it as is for now; keep it for v4.5". Record "old-session first-open unload policy" as a v4.5 optimization item for evaluation; the v4 round does not process it further.
- Relation to v4: item 1 in the v4 gap review is no longer counted as an open high-priority v4 gap; v4 now has high 0 / medium 5 / low 5 = 10 open items. Current defaults, unload code and installed build are unchanged.

### Necessity of the intent-check tools

- Status: pending evaluation | 2026-12-19 | both tools stay mounted as they are; this round does not remove them.
- Question: whether `intent_check` and `intent_heuristic` are worth keeping, given their declaration cost and observed use.
- Measured evidence (2026-12-19): the super session had 77 turns and 404 tool calls with 1 `intent_check` call and 0 `intent_heuristic` calls; rereading the session log while writing this item showed 79 turns and 416 tool calls with the same two counts. `$DSH_HOME/data/agent-loop/intent-heuristics.json` does not exist, so there are no learned entries. The two declarations cost about 672 tokens — `intent_heuristic` 486 and `intent_check` 186 — about 7% of commander's ~9,596-token tool face.
- Coupling: apart from `intent_heuristic`'s own management actions, its entries are read only by `intent_check`. A future removal should remove the two tools as a pair and keep the static asking-discipline prompt section.
- Decision: 2026-12-19 user decision — keep the intent tools for now; record "necessity of the intent-check tools" as a v4.5 optimization item for evaluation and do not remove them in this round.
- Relation to v4: the current v4 gap counts are high 0 / medium 5 / low 5 = 10 open items; this item does not alter them. The high 1 / medium 6 / low 5 = 12 counts at the time this item was recorded are history: the medium tool-face item later closed and the high old-session item moved to v4.5.
