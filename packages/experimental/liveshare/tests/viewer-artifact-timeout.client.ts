/**
 * Per-test budget for the assembled viewer artifact suites.
 *
 * Each file mounts the full Web assembly in jsdom and generates the Host
 * remote faces from source. On the instrumented Windows coverage lane that
 * setup reached 177.7s in a passing shard, leaving no margin under 180s, while
 * one file alone takes about 11s locally. Give the same setup enough budget to
 * finish under that load.
 */
export const VIEWER_ARTIFACT_TEST_TIMEOUT_MS = 240_000
