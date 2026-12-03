/**
 * Heavy suites the coverage aggregate runs uninstrumented in a parallel gate.
 * Membership rule: a suite qualifies only when every coverage-measured
 * file it executes in-process (`coverage.include` spans package src trees;
 * Typert src is threshold-excluded in vitest.config.ts) is already
 * fully covered by other suites, so removing it from the instrumented run
 * changes no threshold outcome. The aggregate still runs every listed suite
 * plain beside the instrumented gate, so correctness signal is unchanged —
 * only the v8 instrumentation tax on compiler- and subprocess-heavy fixtures
 * is dropped.
 *
 * A suite that self-skips on an unbuilt checkout is not coverage evidence: a
 * green gate would otherwise report a suite as covered when it executed no
 * assertion. Such an entry sets `requiresBuiltArtifacts`, so the buildless
 * coverage lanes neither run it nor claim it; only a lane whose exempt gate
 * depends on the build runs it, and that lane sets the environment variable
 * which turns a missing build into a failure instead of a skip.
 */

/** One coverage-exempt suite: a Vitest CLI filter and its exclude glob. */
export interface CoverageExemptSuite {
  /** Positional file filter selecting the suite in the uninstrumented gate. */
  readonly filter: string
  /** Exclude glob removing the suite from the instrumented gate. */
  readonly exclude: string
  /**
   * The suite self-skips without built workspace artifacts. Only the exempt
   * gate of a lane that built them runs it, under
   * {@link COVERAGE_EXEMPT_REQUIRE_BUILD_ENV}.
   */
  readonly requiresBuiltArtifacts?: true
}

/**
 * Set to `1` by the instrumented coverage gate; vitest.config.ts then drops
 * the exempt suites from every project. CLI `--exclude` cannot express this:
 * it does not reach per-project include resolution.
 */
export const COVERAGE_EXEMPT_ENV = 'DSH_COVERAGE_EXEMPT_HEAVY'

/**
 * Set by an exempt gate whose lane built the workspace artifacts. The affected
 * suites then fail when those artifacts are missing instead of skipping, so an
 * exempt suite cannot be counted as executed while it runs no assertion.
 */
export const COVERAGE_EXEMPT_REQUIRE_BUILD_ENV = 'DSH_COVERAGE_EXEMPT_REQUIRE_BUILD'

/** Coverage-exempt heavy suites; keep filter and exclude selecting the same files. */
export const coverageExemptHeavySuites: readonly CoverageExemptSuite[] = [
  // Typert src is threshold-excluded; compiler analysis runs uninstrumented.
  // The generator's tools-catalog registry and
  // cordis-host-runner imports are fully covered by those packages' own tests.
  {
    filter: 'packages/typert/',
    exclude: 'packages/typert/*/tests/**',
  },
  // The webworker-runtime package is outside the coverage requirement by
  // decision: vitest.config.ts threshold-excludes its src, so every suite
  // runs uninstrumented. This tree includes the full-corpus import gate, a
  // single 900s-budget case that spawns a child sweep over every built
  // bundle; inside an instrumented partition it exceeds the Windows
  // partition budget under load.
  {
    filter: 'packages/experimental/webworker-runtime/tests/',
    exclude: 'packages/experimental/webworker-runtime/tests/**',
  },
  // Real child-process fixtures over scripts/ sources, which coverage never measures.
  { filter: 'scripts/install-lefthook.spec.ts', exclude: 'scripts/install-lefthook.spec.ts' },
  { filter: 'scripts/oxlint-contract.spec.ts', exclude: 'scripts/oxlint-contract.spec.ts' },
  { filter: 'scripts/change-scope.spec.ts', exclude: 'scripts/change-scope.spec.ts' },
  // Repository compiler scans measure scripts/ sources only. The epoch-header
  // suite also calls the v3-to-v4 admission guard, covered by its package tests.
  { filter: 'scripts/persistence-schema.spec.ts', exclude: 'scripts/persistence-schema.spec.ts' },
  { filter: 'scripts/persistence-epoch-header.spec.ts', exclude: 'scripts/persistence-epoch-header.spec.ts' },
  { filter: 'scripts/gen-client-catalog.spec.ts', exclude: 'scripts/gen-client-catalog.spec.ts' },
  // Built-artifact proof. Packer/runtime src is threshold-excluded. The suite
  // self-skips on unbuilt checkouts, so it is not coverage evidence: the
  // buildless coverage lanes drop this entry, and only the Windows complete
  // lane, whose exempt gate depends on `build`, runs it against real artifacts.
  {
    filter: 'packages/experimental/webworker-packer/tests/image-loadable.spec.ts',
    exclude: 'packages/experimental/webworker-packer/tests/image-loadable.spec.ts',
    requiresBuiltArtifacts: true,
  },
]

/**
 * The suites an exempt gate runs on a lane that did not build the workspace.
 * @param suites - The roster.
 * @returns Filters of the suites that execute without built artifacts.
 */
export function buildlessCoverageExemptSuites(
  suites: readonly CoverageExemptSuite[] = coverageExemptHeavySuites,
): CoverageExemptSuite[] {
  return suites.filter(suite => suite.requiresBuiltArtifacts !== true)
}

/**
 * Fail, rather than skip, when an exempt gate promised built artifacts and they
 * are absent. A skipped suite executed no assertion, so letting it pass would
 * report coverage the gate never observed.
 * @param suite - Repository-relative spec path, named in the failure.
 * @param artifactsPresent - Whether the artifacts the suite reads exist.
 * @param env - Environment carrying the exempt gate's marker.
 * @throws If the marker is set and the artifacts are absent.
 */
export function requireBuiltArtifacts(
  suite: string,
  artifactsPresent: boolean,
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  if (artifactsPresent || env[COVERAGE_EXEMPT_REQUIRE_BUILD_ENV] !== '1') return
  throw new Error(`${suite}: the coverage-exempt gate runs after the build, but its workspace artifacts are missing;`
    + ' build the workspace before this lane instead of letting the suite skip')
}
