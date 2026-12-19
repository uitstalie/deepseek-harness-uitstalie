# v4.5 design (placeholder)

English | [中文](README.zh.md)

> Status: pending design | 2026-12-18 | Progressive disclosure direction, prompted by the v4 01 unload measurements; no concrete design is decided, and it is not implemented in the v4 round.

## Optimization items

Items deferred to v4.5 for evaluation. Recording an item here neither changes the v4 conclusions nor changes the current tool face.

### Necessity of the intent-check tools

- Status: pending evaluation | 2026-12-19 | both tools stay mounted as they are; this round does not remove them.
- Question: whether `intent_check` and `intent_heuristic` are worth keeping, given their declaration cost and observed use.
- Measured evidence (2026-12-19): the super session had 77 turns and 404 tool calls with 1 `intent_check` call and 0 `intent_heuristic` calls; rereading the session log while writing this item showed 79 turns and 416 tool calls with the same two counts. `$DSH_HOME/data/agent-loop/intent-heuristics.json` does not exist, so there are no learned entries. The two declarations cost about 672 tokens — `intent_heuristic` 486 and `intent_check` 186 — about 7% of commander's ~9,596-token tool face.
- Coupling: apart from `intent_heuristic`'s own management actions, its entries are read only by `intent_check`. A future removal should remove the two tools as a pair and keep the static asking-discipline prompt section.
- Decision: 2026-12-19 user decision — keep the intent tools for now; record "necessity of the intent-check tools" as a v4.5 optimization item for evaluation and do not remove them in this round.
- Relation to v4: the v4 gap counts stay high 1 / medium 6 / low 5 = 12; this item does not alter them.
