# Agent Note: Benchmark gates, the micromark quadratic, and the Windows handover

Status: implemented
Archived: 2026-12-14

English | [中文](2026-12-14-benchmark-gates-and-windows-handover.zh.md)

## Problem

Three things were wrong with how this repository guards performance, and one of them blocked the work itself.

An absolute budget alone cannot separate a slow host from a slow change: `ciTimeBudget` multiplies one recorded expectation by a table of scale factors, so a regression that grows across many commits stays inside the budget at every step. The suite that measures the Markdown math parser inherited that gap, and its widest step (`6,400 → 12,800` repetitions) was not gated at all, which is where a per-paragraph rescan hides.

That rescan was real. A paragraph of `\(\frac{` repeated made the parse superlinear once the document was large: 6,400 paragraphs cost 120.6 ms, 12,800 cost 2,142.2 ms, and 25,600 cost 4,902.0 ms on the reference workstation — 17.8x for the first doubling, 2.3x after it, so the curve is two-stage rather than cleanly quadratic. A CI run failed the `benchmarks 1/2` job on `1600 → 3200` at ratio 3.31 while the same machine's other benchmarks stayed between 1.92 and 2.69, which separated "the code" from "the machine" without argument.

Work on the performance gates also paused mid-flight, and the operator moved to a Windows machine. Everything recorded locally — the failing-file history, the fixed-wait audit, the runner evaluation — lived under `.artifacts/`, which git ignores, so none of it would reach the second machine.

## Decision

The gates, the patch, and the handover material are committed on `cli-desktop`; the following states what each part now is.

### The absolute gate keeps its expectation and the cross-head gate carries strictness

An endpoint is budgeted by its recorded reference expectation times `CI_TIME_SCALE` (2.66) and `PERFORMANCE_BUDGET_HEADROOM` (1.25) in [calibration.ts](../../../../benchmarks/support/calibration.ts), unchanged. What catches a regression is [regression-baseline.ts](../../../../benchmarks/support/regression-baseline.ts) with [verify-bench-regressions.ts](../../../../scripts/verify-bench-regressions.ts): each endpoint is compared with the median of the last five values recorded on the same machine (grouped by `platform|cpuModel|cores`), a run over that median by more than ten percent fails the last bench phase, `--write` records a run and is run by hand, an endpoint with no history is printed and recorded rather than failed, a missing report prints that there is nothing to compare, and an environment document that exists but names no machine throws.

`math-parse-scaling` gates two doublings — `1,600 → 3,200` and `6,400 → 12,800` — because the widest step is where a per-paragraph cost shows up.

### The quadratic is micromark's merge loop, not the math path

`resolveAllText` in micromark's `lib/initialize/text.js` merges adjacent `data` events by splicing the middle of `events` out one run at a time, and each splice moves every later event. The GFM literal autolink text constructs split one text run into a `data` event per atext character, which is the input that loop then merges.

Nothing in the math path is involved, and the exclusions are recorded so they are not repeated: with the autolink constructs unregistered the same input is linear (2.1x per doubling); KaTeX never runs; the `\(`-closing validation is linear, its candidate count being the input size and its serialized bytes exactly six per repetition; and instrumented counters show `tokenizeEmailAutolink` starts 0 and `previousUnbalanced` walks 0.

[patches/micromark@4.0.2.patch](../../../../patches/micromark@4.0.2.patch) replaces that scan with a single pass, keeping the first enter/exit pair and stretching its `end` to the last pair's, and leaves `extraResolver` in place. It names the upstream body it replaces and carries a self-contained `TODO(perf)`: the reproduction, both sets of measurements, and the drop condition — re-measure the three sizes when a release rewrites `resolveAllText` without a per-run splice, and keep the patch only if the ratio still exceeds twice per doubling. After the patch the same sizes cost 75.2 / 149.7 / 276.9 ms (1.99x and 1.85x).

### There is no per-run machine calibration

A same-run reference clock was implemented and then removed. Rounds per fixed window are stable (45.62M on the reference workstation, 0.13% spread), but its pin named `reference-m4-pro`, and no job runs on that profile: the benchmarks job stays on hosted Linux by design, and the macOS runners are `macos-latest` plus a self-hosted packaging trial. A switch that only closes when one person runs one command on one laptop would read as calibration without ever applying, so the scale stays static.

### What remains unverified

Three results were open when work paused, all read from CI run `49135416022` (Linux) and `49135416052` (Windows): the serial `local-head.host.spec.ts` file wall clock (about 150s expected; 108.2s was the concurrent version and is not current), the `6400 → 12800` ratio in the `benchmarks` job after the patch (local 1.99), and whether the failure set returns to the recorded baseline of 16 coverage files plus 2 artifacts files plus 19 web files.

The first action on the Windows machine is to read those runs, not to change code: `benchmarks` logs the `repeated \(\frac{\)` line with five sizes and `ratios`, and the coverage shard logs `✓ … local-head.host.spec.ts (14 tests) …ms`.

### Fixed waits and the local audits stay summarised here

[verify-no-fixed-waits.ts](../../../../scripts/verify-no-fixed-waits.ts) scans `apps/` and `packages/` for `waitForTimeout`, bare `setTimeout`, and `Start-Sleep` in PowerShell scripts, and only shrinks: the baseline in [no-fixed-waits.baseline.json](../../../../scripts/no-fixed-waits.baseline.json) holds a count per file with a reason, a new or rising count fails, and a lower count needs `--write`. The audit behind it found 747 fixed waits across 367 files, judged each of the first 190 individually, and left 33 PowerShell sleeps unchanged because they are bounded polling steps, fixture bodies, or backoff. A wait must be a bounded predicate with a deadline, and `agent.status=running` is not usable as a trigger because it flips before the user message reaches the log.

The other local reports — the ACP refresh log and the lost-branch change list — were session records whose outcome is in the code and the commits; they are not re-carried, because a note that copies a changelog is stale the next day.

### The known-red set is a baseline with reasons

The recorded baseline is 16 coverage files plus 2 artifacts files plus 19 web files. A run is judged against it before any code is touched: a failing file outside it is a new finding, and a file inside it that stays red across three heads is a fixture problem rather than a flake. That list changes every run, which is why it is compared rather than tracked.

### The persistent runner was evaluated, not built

A long-lived runner would take a Git-reading suite from 834 spawns to one per runner, but it moves containment from one unit per command to one per runner: today `ctx.sandbox.confine` runs in the parent per command, and the platform scope or Job object wraps that process. One subprocess costs 0.11s on the reference workstation and 0.20s on the CI coverage runner, both measured, so a design that starts one process per command pays that twice over on CI. The decision is the operator's, and it is not implemented.

## Alternatives considered

**A per-run reference clock that prices every budget.** Removed, because the only machine whose rounds were recorded is not a CI machine, and an inactive pin reads as calibration while never applying.

**Reporting the quadratic upstream and waiting for a release.** Kept as a written `TODO(perf)` inside the patch with the reproduction and the drop condition, but not as the release path: this repository pays the cost on every run, and the patch is small enough to carry.

**Legacy: a pathological-input bound instead of a fix.** Would have capped the opener length and degraded the parse with a log line. The root cause turned out to be one dependency loop, so the bound would have hidden a fixable cost.

**Leaving the widest doubling ungated.** Rejected: the regression appeared exactly at `6,400 → 12,800` while the reference step was still inside its budget in the small-size regime, which is the failure the cross-head gate and the second step now catch.

## Consequences

The benchmark suite gains a second doublings gate and a per-machine regression baseline, and pays for it with a checked-in baseline file that only a person moves, plus a full comparison at the end of the last bench phase. A slow host no longer reads as a regression, and a slow change does.

The Markdown parser loses its superlinear behaviour at no behavioural cost: 240 Markdown cases and the benchmark pass, and the merge keeps the semantics it had. The repository now carries one patch against micromark 4.0.2; when that loop is rewritten upstream, the patch is dropped after re-measuring three sizes.

The spawn cost is the standing constraint on any further Git-reading test work: 0.11s locally and 0.20s in CI mean a per-command process design pays twice over in CI, which is recorded in the `local-head` spec's `TODO(perf)`.

The handover survives a machine move: this note is tracked, and so is the patch, so a clone plus `pnpm install` reproduces the state; the local audit tables that are not tracked are derivations whose conclusions and method are recorded here.

### Windows handover commands

```sh
git clone https://github.com/uitstalie/deepseek-harness-uitstalie.git
cd deepseek-harness-uitstalie && git switch cli-desktop
pnpm install
# The micromark patch must be applied: the installed copy must contain the single-pass merge.
grep -n "Merge adjacent .data. events in one pass" node_modules/.pnpm/micromark@4.0.2_*/node_modules/micromark/lib/initialize/text.js
pnpm run build:native-system
pnpm vitest run packages/client/ui-primitives/tests/markdown-math.client.spec.ts
pnpm run test:bench
```

If `grep` prints nothing the patch did not apply: re-run `pnpm install` and confirm `pnpm-workspace.yaml` still lists `micromark@4.0.2`, because a package manager that ignores `patchedDependencies` silently restores the quadratic loop.
