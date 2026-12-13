# Agent Note: Client math parsing scaling gate lives in the benchmark lane

Status: implemented

English | [中文](2026-12-13-client-math-scaling-benchmark.zh.md)

## Problem

`markdown-math.client.spec.ts` timed the same unclosed-opener corpus at 3,200 and 6,400 repetitions inside `test:coverage`, the lane that runs every test under V8 coverage instrumentation. The bound was a ratio — full ≤ max(half × k, 50 ms) — but both terms carried that instrumentation's per-parse overhead, which moves with the load of a shared runner. One host measured 2.60 against k = 2.5, went green on the previous run, and a later run spent 135 s on the same case and hit its 120 s timeout, so one unchanged parser produced red, green, and timeout across three runs. A measurement that reports the instrumentation rather than the parser cannot gate a parse budget.

## Decision

The scaling bound moves to `benchmarks/math-parse-scaling`, whose `test:bench` lane runs compiled workers under plain Node without coverage instrumentation. The case keeps the corpus, both sizes, the minimum of three runs per size, the 50 ms floor, and the coefficient 3.0.

- **Workload**: fourteen openers that leave a formula open, each repeated to 3,200 and 6,400 occurrences and parsed by `parseGfmWithMath` from `packages/client/ui-primitives/src/client/markdown/parse.ts`.
- **Timing boundary**: one `parseGfmWithMath` call per sample, `performance.now()` around it, the fastest of three samples per size. The budget is the ratio between the two sizes; being dimensionless, it takes neither the shared CI time scale nor variance headroom.
- **Calibration**: a linear parse bottoms out at 2.0 and can only measure above it, while a quadratic opener reaches about 4×, so 3.0 fails one and still absorbs the worker's scheduling noise. The failure message names the opener and prints both sizes, their ratio, and the limit.
- **Memory endpoint**: none. The case allocates one parse tree per sample and retains nothing beyond it.
- **Known exclusions**: instrumentation overhead, Client startup, and rendering are out of scope; other benchmark directories own those paths.

The coverage lane keeps the functional half of the case: both sizes of every opener must still parse to no formula node. That is the behavior the timing bound defends, and it costs about a third of the former run time.

## Alternatives considered

**Keep the ratio in the instrumented lane and raise the coefficient again.** It loses because the overhead it absorbs is not a function of the parser: every raise records what the last runner measured, and the next fast or slow host reopens the same question.

**Keep the timing case in the spec behind an "is this lane instrumented" check.** It loses because a case that skips itself in the lane that runs it every time gates nothing; the repository would carry a budget no CI job enforces.

**Raise the test budget from 120 s to 240 s and stop there.** It loses because it hides the timeout while leaving the ratio measured through instrumentation, which is the defect that produced the three-way flip.

**Drop the scaling bound and keep only the functional assertion.** It loses because no other gate fails an opener whose parse becomes quadratic; the functional assertion sees correct output at any cost.

## Consequences

The coverage lane stops spending 12 s to 135 s on a case it could not judge, and its timeout no longer reports runner load as a parser defect. The benchmark gate gains a Client parsing path it did not cover, so a change that makes an unclosed opener quadratic fails in a lane whose numbers are comparable across runs. The cost is a second place to update when the corpus changes: the functional loop in the spec and the worker's `OPENERS` list name the same fourteen inputs.
