# Packaged smoke `/desktop-smoke-install` 120-second timeout: instrumented investigation

English | [中文](packaged-smoke-install-timeout-investigation.zh.md)

Status: investigation/diagnosis complete, evidence only; no code, timeout-threshold, or delivered-artifact change; pending decisions not approved; incidental defects await user decision | 2026-12-26 | task `task-fa10a0038979202c`. Investigation completion does not mean a product fix or passing acceptance; every candidate direction in this document is unapproved and unimplemented.

## Background and delivered artifact

In the first full packaging chain, the preceding NSIS and Office stages passed, and `smoke-packaged-runtime` hit the 120-second client timeout (`TimeoutError`) at `/desktop-smoke-install`, so the whole command exited 1; an earlier separate rerun of the same delivered artifact had exited 0 (that run did not load the `.env.windows` wrapper environment). To locate the timeout, a temporary logging-only instrumented reproduction was run from 2026-12-26 10:15:50Z to 10:58:49Z (Asia/Shanghai 18:15–18:58) without changing product source, the 120-second timeout, assertions, or the delivered artifact; these samples cannot separate environment differences from run variance, so only the fact that baseline run-01 reproduced the timeout immediately after loading the formal wrapper environment is recorded.

The delivered artifact is `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/deepseek-harness-0.4.0-alpha.2-win-x64-unsigned.exe` (0.4.0-alpha.2, unsigned, 366,137,268 B, checksum `de3271d3525fbe3df3e91549dacf0102c5cc988bb4a60b2857b12fbe5d2282ed`, built from the `cli-desktop` commit after merging upstream `master`). After the experiment, the exe's size and checksum were verified unchanged.

Baseline run-01 executes the unmodified `apps/desktop/scripts/smoke-packaged-runtime.ts --unsigned` directly with only outer `fetch` preload timing. Instrumented samples extract the original `win-unpacked/resources/app.asar` to the temporary copy under `.dsh/scratch/smoke-diag/runtime-extract` (the original is read-only) and add logging-only probes to four compiled `lib/index.js` files in the copy: `@deepseek-ai/dsh-plugin-manager`, `@deepseek-ai/dsh-hmr`, `@deepseek-ai/dsh-app-boot`, and `@deepseek-ai/dsh-bundled-plugins`; the diagnostic driver still calls the unmodified `smokePreparedRuntime()` and the original unmodified `DeepSeek Harness.exe`, only adding the `runtime` layout directory to the temporary copy. The original `app.asar`, the delivered `dsh` runtime, and product source are never written.

The environment construction reuses `loadDesktopPackageEnvironment('win32', process.env, APP_ROOT, { unsigned: true })` → `desktopElectronBuilderEnvironment(env, true)` → `withoutWindowsSigningEnvironment` → `withoutDesktopUploadCredentials`, matching the win-x64 `--unsigned` path of `package-target.ts`, and loads the formal `.env.windows` wrapper environment. Five `.env.windows` keys actually enter the smoke environment: `DSH_DESKTOP_AUTO_UPDATE_ENV`, `DOWNLOAD_TEST_ORIGIN`, `DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN`, `DSH_DESKTOP_MANDATORY_UPDATE_CONFIG`, and `DOWNLOAD_TEST_RELEASE_ID`; `DSH_DESKTOP_WINDOWS_COMPRESSION_LEVEL` is also removed on the formal path by `withoutWindowsSigningEnvironment`, not missed during loading. Each run uses a fresh temporary `dsh-scratch-home-*` minted by smoke itself and a temporary native cache; nothing is installed into a real profile, and no system or antivirus setting is changed and no unrelated process is killed.

## Valid end-to-end samples

This record counts a run as a valid end-to-end sample when it reaches `/desktop-smoke-install` and meets no diagnostic-driver error, rename EPERM, or other failure; in the same environment loading the formal `.env.windows` wrapper environment there are six:

| run | mode | command exit | process wall | `/desktop-smoke-install` fetch | installation result |
|---|---|---:|---:|---:|---|
| run-01-baseline | baseline, unmodified delivered artifact | 1 | 257.95 s | 120,004.5 ms, `TimeoutError` | 120-second timeout |
| run-04-instrumented | instrumented | 1 | 293.23 s | 120,014.7 ms, `TimeoutError` | 120-second timeout; pnpm already exited 0, last host event was `reload.begin` |
| run-07-instrumented | instrumented | 0 | 229.28 s | 102,140.8 ms, HTTP 200 | `application:"failed"`, `stage:"enable"`, `error.code:"operation-error"` |
| run-08-instrumented | instrumented | 0 | 237.56 s | 83,502.2 ms, HTTP 200 | `application:"failed"`, `stage:"enable"`, `error.code:"operation-error"` |
| run-09-instrumented | instrumented | 0 | 200.52 s | 69,123.2 ms, HTTP 200 | `application:"failed"`, `stage:"enable"`, `error.code:"operation-error"` |
| run-13-instrumented | instrumented | 0 | 245.63 s | 75,523.0 ms, HTTP 200 | `application:"failed"`, `stage:"enable"`, `error.code:"operation-error"` |

Two of the six were cut off by the 120-second client timeout (`AbortSignal.timeout(120_000)`); four returned HTTP 200 and the smoke command exited 0, with install fetch at 69,123–102,141 ms (median 79,512.5 ms). The installBundle JSON of those four returns is `application:"failed"`, `stage:"enable"`, `error.code:"operation-error"`, so they are recorded only as "four returns / exit 0, with installation result reported failed" and must not be recorded as four successful installations or as all green. The largest returning sample is 102.1 s, leaving only 17.9 s to 120 s.

## Where the timeout runs stopped, and the boundary

Exact timeline of run-04 relative to the `/desktop-smoke-install` fetch start:

| Relative time | Event |
|---:|---|
| +0 | `fetch.start` at 10:27:11.935Z; `install.enter` about 5 ms later |
| +1.064 s | `registry.end` (1,017.75 ms) |
| +17.897 s | `pnpm.child.exit` (child 16,829.4 ms, exit 0); `install.runPnpm.end` at +17.957 s |
| +18.010 s | `publishAndReload.begin` |
| +18.011 s | `reload.begin` |
| +18.011 s to +120.015 s | no `reload.end`, `hmrReconcile.end`, or `install.settled`; at 10:29:11.950Z the client `TimeoutError` aborts, total fetch 120,014.7 ms |

So pnpm had already exited 0 about 18 seconds after install began, and the following roughly 102 seconds all fall inside the activation recomputation call chain of `PluginManager.reload()` → `hmr.reconcileProfile(requiredIds)` until the 120-second client timeout. Baseline run-01 (delivered artifact unchanged, outer fetch timing only) was also interrupted by `TimeoutError` at 120,004.5 ms after `fetch.start` (10:17:53→10:19:53), showing the timeout is not caused by instrumentation.

Boundary: run-04 ran before the app-boot/bundled probes existed, so when the timeout occurred it cannot be subdivided into millisecond attribution among `readProfilePatchLayers` and the sub-stages inside `hmr.reconcileProfile`; the timeout sample is proven only down to the `PluginManager.reload()` → `hmr.reconcileProfile(requiredIds)` call chain. The breakdown of returning samples below shows that about 71%–74% of this chain is the repeated verification/rematerialization of `ensureDefaultBundledPlugins`; the timed-out run most likely had that slow step amplified further, but that run did not directly capture the sub-stage timestamp, so the returning-sample share cannot be taken as the measured share of the timeout run.

## Stage timings in the returning samples

The stage breakdown (milliseconds) of one full `/desktop-smoke-install` fetch is below. run-07 ran before the app-boot `haVerified`/bundled sub-probes took effect, so some small entries are "—" while the main stages are complete.

| Stage (real await/synchronous call boundary) | run-07 | run-08 | run-09 | run-13 |
|---|---:|---:|---:|---:|
| **install fetch total** | **102,140.8** | **83,502.2** | **69,123.2** | **75,523.0** |
| `installBundle` → `change` acquires the profile write lock | about 10–30 | about 10–30 | about 10–30 | about 10–30 |
| `readRestoredFiles` (package.json/pnpm-lock.yaml) | 20.6 | 22.4 | 18.3 | 22.9 |
| `registryPlan` ← `readProfileRegistry` (`pnpm config get registry` subprocess) | 859.7 | 1,232.1 | 641.2 | 674.9 |
| `runPnpm(['add', <local plugin>])` subprocess exit (all exit 0) | 15,699.7 | 14,391.7 | 13,182.9 | 16,097.3 |
| `resolveAndInstallRequirements` (missing=0) | 6.5 | 5.0 | 7.4 | 5.7 |
| `selectBundle` (writes the profile manifest) | 43.8 | 33.8 | 33.9 | 35.9 |
| `reload.begin` → `readProfilePatchLayers` return | 52,834.8 | 49,522.5 | 40,952.6 | 41,696.1 |
| of which `loadProfileDirectory → ensureDefaultBundledPlugins` (first after pnpm add) | — (not subdivided) | 49,429.7 | 40,884.5 | 41,604.6 |
| `hmr.reconcileProfile` total (includes readProfilePatches, compare, planReplacement, recompose) | 16,324.3 | 18,146.6 | 14,123.7 | 16,833.3 |
| of which `recompose.computeLatestResolution` (calls `loadProfileDirectory` again) | 5,739 (another background reconcile at the same time: 5,466) | 6,855 | 4,924 | 6,649 |
| `recompose.entryUpdate` (applies the new generation) | 1,387.2 | 1,612.2 | 1,758.6 | 1,563.2 |
| `ensureBundled` calls in install fetch / total | — (not in the probe) | 3 calls / 61,591 | 3 calls / 50,260 | 3 calls / 53,631 |

The absolute majority of the returning samples is the cumulative `ensureBundled` time: 3 calls within install fetch (1 for the first activation after pnpm add, 2 inside `hmr.reconcileProfile()`). run-08 is 61,591 ms / 83,502 ms (74%), run-09 is 50,260 ms / 69,123 ms (73%), and run-13 is 53,631 ms / 75,523 ms (71%); run-07's probe did not include this total. Other reproducible facts: `registryPlan`/`readProfileRegistry` 0.64–1.23 s, `runPnpm(['add', local plugin])` 13.18–16.10 s and all exit 0, `resolveAndInstallRequirements` (missing=0) about 5–7 ms, `selectBundle` 34–44 ms, `hmr.reconcileProfile` total 14.12–18.15 s, and `recompose.entryUpdate` 1.39–1.76 s; neither registry nor pnpm is the timeout source.

### Repeated whole-tree verification and rematerialization

Source and measurement agree: `loadProfileDirectory()` calls `ensureDefaultBundledPlugins()` on every call; the latter runs `verifyBundledPluginTarball` (8 tarballs, about 27 MB total) and `hasVerifiedMaterialization` for each of the 8 built-in plugins, and `hasVerifiedMaterialization` verifies the tarball again and calls `digestMaterializedTree` for a full SHA-512 digest over the materialized tree under the profile. Every call walks and reads about 17,700 file/directory entries and about 110 MB of materialized trees; in the first eight tree digests of run-08/09/13, probes on the file branch measured 15,690 regular files totaling 109,812,274 B (about 110 MB).

Take the first `ensureDefaultBundledPlugins` call during activation in run-08 as an example (10:45:04→10:45:53, 49,429.7 ms): `changed=0` (marker unchanged) still extracts and places all 8 plugins again with `tar.exe`, then digests the entire tree a second time. In source, `verifiedMaterializations` is an in-process record; `pnpm add` rewrites/relinks these built-in plugin directories under the profile, so the first `hasVerifiedMaterialization` after it observes a tree digest different from the record and rematerializes even when `changed=0`. Event order and the cache implementation support this explanation; no per-directory before/after file diff was taken.

The first reread/rematerialization (`reload.begin` → `readProfilePatchLayers` return) measured 40.95–52.83 s, of which the first `ensureDefaultBundledPlugins` itself was 40.88–49.43 s (run-08/09/13); `hmr.reconcileProfile()` calls `loadProfileDirectory → ensureDefaultBundledPlugins` two more times at 4.3–6.1 s each (accelerated by the OS file cache), and with `recompose` and `entryUpdate` the `hmr.reconcileProfile` total is 14.12–18.15 s. These are measured structural-cost and slow-path evidence; they do not amount to proof that the 120-second threshold is insufficient, and the timeout sample was not subdivided to this sub-stage.

## Incidental findings and other failure modes

### Runs excluded from the six-sample distribution

The following runs did not enter the six valid end-to-end samples:

| run | exit | wall | condition |
|---|---:|---:|---|
| run-02-instrumented-setup-fail | 1 | 17.6 s | the diagnostic driver layout lacked the `runtime-extract/runtime` sibling directory, an artificial setup failure; corrected by adding a junction, not a product failure |
| run-03-instrumented | 1 | 166.2 s | reached install; pnpm add hit `EPERM: rename package.json.<n> -> package.json` while rewriting `package.json` at about 7.15 s, installation result `failed/install`; not a 120-second timeout |
| run-05/run-10/run-11-instrumented | 1 | 35.6 / 33.4 / 21.1 s | startup-time `materializeTarball` hit `EPERM rename` (token-calculator or models), never reached install |
| run-06-instrumented | 0 | 227.9 s | an app-boot `entryUpdate` probe variable-scope error artificially turned the installation result into failed; corrected before run-07, so this run's timing is for reference only |
| run-12-instrumented | 1 | 149.9 s | reached install (fetch returned HTTP 200 in 37.06 s with `application:"failed"`), then activation-time `ensureDefaultBundledPlugins → materializeTarball` hit `EPERM rename`; not a timeout |

During the experiment, this machine's `%TEMP%` showed 4 `materializeTarball` rename EPERM failures (run-05/10/11 at startup, run-12 during activation) and 1 pnpm rename EPERM failure (run-03); they may come from file occupation by external scanning or indexing, but the specific source was not established, and no antivirus or system setting was changed. It fails fast at startup or activation (host fatal at startup, or HTTP 200 + `application:"failed"`), is a different failure mode from "stuck until 120 seconds", and is not attributed to the 120-second timeout; whether to evaluate bounded retries, delays, or error diagnostics is a pending decision and was not implemented.

### Smoke false positive from checking only HTTP and the route

run-07/08/09/13 returned HTTP 200 from `/desktop-smoke-install`, but the JSON is `application:"failed"`, `stage:"enable"`, `error.code:"operation-error"`, and the diagnostic text is `dsh: warning: 1 entry did not activate` plus `home-backup (@deepseek-ai/dsh-home-backup): HomeBackupError: home-backup: refusing destination "<scratch-home>\dsh-backups": it must be an absolute directory outside the harness home and must not contain it`. `apps/desktop/scripts/smoke-runtime.ts` checks only `installation.ok`, then the HTTP 200 and text `installed plugin ready` of `/desktop-smoke-installed`, not the `application` or status in the returned JSON; the new plugin actually started, so that route still returns 200 and the whole smoke still exits 0. This is a false positive in the test assertion plus the smoke environment's home-backup destination configuration, not caused by this instrumentation; the assertions, environment configuration, and home-backup validation were not modified.

### home-backup rejects the temporary scratch destination

`home-backup` requires the backup destination to be an absolute directory outside the harness home that does not contain the harness home. The smoke run's fresh temporary `dsh-scratch-home-*` passed `<scratch-home>\dsh-backups` as the destination, which was refused, causing the installBundle `application:"failed"` with `stage:"enable"` described above. This is an environment configuration problem, not a successful installation; whether to change the smoke destination configuration or the assertion is tracked under pending decisions.

## Conclusion limits and pending decisions

- Measured conclusion: in the same environment, two of six valid end-to-end samples were cut off by the 120-second client timeout, and four returned HTTP 200 at 69.1–102.1 s with the whole command exiting 0, but those four installation results are all `failed/enable`; the largest returning sample is 102.1 s, leaving 17.9 s to 120 s.
- Attribution limit: the timeout samples stuck in the `PluginManager.reload()` → `hmr.reconcileProfile(requiredIds)` call chain after pnpm exited 0, for about 102 s until the client aborted at 120 seconds; the timeout run was not subdivided into `readProfilePatchLayers` or the sub-stages inside `hmr.reconcileProfile`, and the returning-sample shares cannot be treated directly as the timeout run's measured attribution.
- Structural finding: registry and pnpm timings are normal; in the returning samples `ensureDefaultBundledPlugins` accumulated 50.3–61.6 s over 3 install-fetch calls (about 70%–74% of install fetch), and the first reread/rematerialization took 40.9–52.8 s, re-verifying every time about 17,700 file/directory entries and about 110 MB of materialized trees. This is measured evidence of a slow path; whether it shows the 120-second threshold is "insufficient" remains open, and these samples alone cannot assert the threshold is insufficient or that the root cause is fixed.
- Incidental defects: smoke checks only HTTP 200 and the `/desktop-smoke-installed` route, so `application:"failed"` still exits 0; home-backup rejects the backup destination inside the temporary scratch home; rename EPERM is a different failure mode.
- Status: this round only collected evidence; the 120-second threshold stays unchanged, and no product source, assertion, configuration, delivered exe, or profile was modified, with no product commit. Investigation completion is not a product fix or passing acceptance. The items awaiting user decision are all unapproved and unimplemented: (1) prioritize fixing the smoke false-positive assertion (check the returned `application`/status and fail on failure, or fix the smoke environment's home-backup destination configuration); (2) evaluate reducing the repeated full verification and rematerialization on every profile reload/recompose (including directories rewritten by `pnpm add`, caching, or call count); (3) separately evaluate rename EPERM stability and diagnostics, such as bounded retries or delays; (4) whether to adjust the 120-second threshold — current evidence does not support directly relaxing it, and adjusting before attribution is not recommended.
- This record does not change the status of previously implemented items, nor the P2/P3 counts or conclusions of the [plugin atomic-action audit](plugin-atomic-action-audit.md).

## Evidence and verification

- Original evidence (untracked, uncommitted): `.dsh/scratch/smoke-diag/REPORT.md`, `summary.json`, `pass-metrics.json`, and each `run-*/`'s `diag.jsonl`, `console.log`, `meta.json`, and `env-check.json`; probe scripts and the diagnostic driver also exist only under `.dsh/scratch/smoke-diag/`. This document records only reproducible times, samples, and limits, and commits no raw logs, scripts, or local absolute paths.
- Post-investigation check: `HEAD` and `origin/cli-desktop` are the same task-start commit; `git status --short` shows only `?? packages/experimental/cua-windows/`, and `git diff --stat` is empty; the delivered exe's 366,137,268 B and checksum are unchanged; the original `win-unpacked/resources/app.asar` modification time is unchanged, and the source `dsh`'s `dsh-plugin-manager/lib/index.js` hash is unchanged.
- Cleanup: the temporary `.dsh/scratch/smoke-diag/runtime-extract` (including the extracted runtime and junction) and temporary extracts such as `inspect` were deleted; `%TEMP%` temporary directories `dsh-scratch-home-*` and `desktop-native-smoke-*` from this run and leftover processes from this run were cleaned up (older directories with historical dates were left untouched). The original `resources/runtime` was read only through a junction and is intact after removing the junction.
- Scope of change: documentation only; product source, tests, the 120-second threshold, assertions, build artifacts, profile, and `packages/experimental/cua-windows/` were not changed; no repackaging, no exe overwrite, and no diagnostic log commits.
