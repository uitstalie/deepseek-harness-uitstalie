# code_lint: unified code-convention tool and rules

English | [中文](code-lint-rules-and-tool.zh.md)

Status: design only, not implemented | 2026-12-28 | Source: the user asked for a v4.5 code_lint tool design that carries code conventions uniformly and treats "patching a patch until it winds tighter" as a kind of code non-compliance. This document records only the design and rule sources; no tool, plugin, rule code, configuration, or installed build changes. The rule list, interfaces, and phases are design proposals awaiting review.

## Conclusion

code_lint is the harness tool and rule entry that carries code conventions uniformly; writing_lint continues to own reader-facing non-code documents. Compilers, type checking, formatting, existing linters, duplication checks, and tests keep owning the problems each can decide mechanically; code_lint does not reimplement those checks and takes only the architecture and evolution discipline they cannot catch and the team reviews verbally again and again.

The first rules come from the F1–F7 remediation. They abstract into six groups: single authority, explicit skip, effective configuration, copied drift, live projection, and masked failure. Rules target invariants, not a count of `if` layers; every rule ID is stable and indexable.

code_lint separates deterministic violations from semantic leads. Only a deterministic rule with reproducible evidence can turn a gate red; a semantic lead is only a prompt for inspection, cannot count as a violation, and cannot be written as a pass. The tool's own non-execution, unsupported language, parse failure, or timeout enters an explicit coverage report; silent skipping or evidence-free fallback to green is not allowed. The tool does not edit code automatically and does not grant automatic waivers.

## First rule sources: F1–F7 remediation cases

F1–F7 are merged on `cli-desktop` and represent different sides of one class: a second authority appears for the same decision, then a later feature, default, configuration, or project overlay adds another guard, and only further patches remain. The table takes only reusable general categories from the cases; it does not turn commit details into rules.

| Case | Observed code non-compliance | Abstract group | Rules |
|---|---|---|---|
| F1, F2 | `sessionIndexStatus` and `sessionSearchDefaultBundle` are declared in the feature registry with no real consumer, while the choice of the default optional bundle is duplicated between the feature and profile templates | single authority, explicit skip | `CL-OWNER-01`, `CL-SKIP-01` |
| F3 | The chat preset's native tool-registry allow list and `tool-face.allow` both decide the tool face, so the two sources can disagree | single authority, copied drift | `CL-OWNER-01`, `CL-DRIFT-01` |
| F4 | Shipped presets write an empty allowlist, so the default semantics declared by `subagentPresetDefault` are shadowed by an earlier configuration and disabled and enabled behavior do not match | effective configuration, explicit skip | `CL-CONFIG-01`, `CL-SKIP-01` |
| F5 | Seat variables and personality sections read a stale preset snapshot from the session header instead of the registry's live projection | live projection | `CL-LIVE-01` |
| F6 | agent-instructions-plus copies the native configuration and the 65536 budget; after the native service publishes its resolved result the two configurations can still drift | single authority, copied drift | `CL-OWNER-01`, `CL-DRIFT-01` |
| F7 | Whole-turn unloading depends on `compactionUnload` and `workspaceDecisionSeam` without declaring the dependency; the removed `wholeTurns` old key and unknown switches must not be silently accepted | effective configuration, explicit skip | `CL-CONFIG-02`, `CL-SKIP-01` |

These cases also share a structural trait: a decision holds only locally and stops holding at another entry, default, configuration layer, or session moment; the repair should return to the single owner and delete the duplicate source, or declare the dependency and rejected key names in the registry, not add another layer of condition.

## Rule groups and stable rule IDs

Rule IDs use `CL-<group>-<number>`, numbered in addition order within a group and never reused. The detection layer is either `deterministic` (reproducible evidence and blocking) or `semantic-lead` (inspection prompts only). The default severity is the starting point in the rule definition; whether a specific hit blocks is decided together by the output status and gate policy.

| ID | Rule | Detection layer | Default severity | False-positive boundary and review point |
|---|---|---|---|---|
| `CL-OWNER-01` | One decision has one authoritative owner; derived views, aliases, presets, and downstream layers read the owner and do not copy the decision itself | mixed | error (proven duplicate declaration) | Requires proving both places decide the same behavior with independent read paths; a single reference, cache, or display-only copy is not a violation, and cross-module semantics need review |
| `CL-SKIP-01` | A feature switch must be declared true/false in the feature registry and its name must have a real consumer; ad hoc local false/undefined is forbidden, as is becoming ineffective through an earlier switch | mixed | error (proven no consumer or second switch) | A registry entry present in the build layer but only as a placeholder, or a consumer legitimately disabled by another explicit switch, needs declaration and consumption evidence; never decide by switch count |
| `CL-SKIP-02` | A capability that did not run must explicitly report unsupported, disabled, or not covered; unknown data stays unknown and is not guessed by default, nor confused with a skipped capability | mixed | warn (deterministic evidence is error) | Missing data fact and unchecked rule are two states; a justified default belongs to normal semantics and must be declared and tested at the rule owner |
| `CL-CONFIG-01` | Every declared configuration key must have a real read site and affect behavior, and must not be shadowed by an earlier condition or higher-priority layer without notice | mixed | error (proven declaration with no read) | Conditional branches need reachability evidence; keys kept for compatibility but already rejected, and test-only fields, follow their declaration; a condition's existence is not a violation |
| `CL-CONFIG-02` | Unknown keys, deleted keys, and invalid switch combinations are explicitly rejected or reported at the earliest resolvable point, not silently accepted as a no-op | mixed | error (proven silent acceptance) | Old values kept only for a real compatibility layer follow effect classification and documented migration; a rejection with a clear migration note is not a violation |
| `CL-DRIFT-01` | Constants such as defaults, allowlists, and budgets have one owner; when copied elsewhere, the source and synchronization method must be named or it is treated as drift risk | mixed | error (proven duplicate literal table) | External protocol or security constants may appear in several places when the rule owner declares them the same source; independently written test expectations are not copies |
| `CL-LIVE-01` | Runtime decisions read the live service, resolved configuration, or registry projection, not a startup snapshot, stale session-header value, or copied field | semantic lead | lead | A snapshot is valid when it is an explicit data contract or historical fact; the rule applies only when the registry is authoritative and the snapshot can be stale |
| `CL-MASK-01` | Failure must not be masked by fallback, retry, or an empty result; when an answer is unavailable, report unknown or a structured error, and a failure path must not return a default that looks successful | semantic lead | lead | A transient network failure that succeeds after retry and a declared protocol fallback may exist, but the raw diagnostic must be kept and visible at the owner |

The groups relate as follows: `OWNER` decides who decides, `SKIP` decides which capabilities run, `CONFIG` decides whether configuration is effective, `DRIFT` governs copied facts, `LIVE` governs whether the decision reads the current value, and `MASK` governs whether failure is hidden. Mechanical items already covered by existing `verify-*` gates get no second rule; a rule definition may reference them as evidence sources.

## Not every multi-condition, compatibility layer, or validation is a smell

Several conditions are not a violation by themselves. When one condition corresponds to one independent, real constraint, one external data validation, one security boundary check, or one compatibility layer with a migration note, it is a correct implementation. A violation is judged by a decision made twice, a declared configuration or switch that does not take effect, a failure swallowed silently, or layers without an owner piling up; not by the count of `if` layers, and not by the presence of a default or fallback literal.

The boundary between "unknown is not guessed" and "a capability is silently skipped" is this: when a data fact is unavailable, return unknown or an error with the missing evidence, and do not invent a default; when a rule or capability did not run because the language is unsupported, parsing failed, or configuration disabled it, the coverage report must state that it did not run and why, and it cannot count as a pass. Neither may turn green without evidence, but the former is the state of an answer and the latter is the state of check coverage.

## Rule model and single authority

Each rule's complete definition is the single authority: stable ID, rule statement, rationale, applicability and languages, severity and evidence requirement, detection layer, false-positive boundary, fix direction, version, and owner. Rule tables in documents, rule descriptions in tool output, review checklists, and CI prompts are all generated from or reference that one definition; a second handwritten copy is not allowed. The writing_lint precedent of `assets/rules.yaml` as the single rule-text source is reused as the pattern, and code_lint adds executable detection metadata on top of it.

| Field | Meaning | Requirement |
|---|---|---|
| `id` | Stable rule identifier in `CL-<group>-<number>` form | Never reused; a deprecated rule keeps its ID and replacement note |
| `statement` | One decidable rule | Describes an invariant, not patch wording for one commit |
| `rationale` | Why the behavior is dangerous | Gives a reproducible consequence or real case, not a restatement of the rule |
| `scope` | Applicable languages, file types, paths, and modes | Reports `not-applicable` when inapplicable, never a pass |
| `severity` and evidence requirement | Default level and minimum evidence | Insufficient evidence may only demote to lead or uncovered, never report a violation |
| `detection` | `deterministic` or `semantic-lead` | The detection layer decides whether it can block; heuristics do not declare themselves certain |
| `falsePositiveBoundary` | Cases explicitly not judged as violations | The rule owner updates it with cases |
| `fixDirection` | Repair direction, not an automatic patch | Names the owner to return to or the duplicate layer to delete |
| `version` and `owner` | Definition version and the person or role maintaining it | Semantic changes bump the version; output carries the definition version |

Rules are discovered and selected through one registry. Repository extensions and downstream overlays may only add rules, select a subset, or raise severity under the same contract; they cannot rewrite the statement of an existing ID, lower a mandatory rule, or copy detection logic. Any tightening or relaxation records its decision, evidence, and applicability. Selection results and non-execution reasons enter the report's coverage matrix item by item. Detection adapters only compute reproducible evidence for a rule ID; they own neither rule text nor severity.

## Tool and execution architecture

### Shared engine and entries

The `code_lint` harness tool, CLI, and CI entry share one engine and one adapter set. The engine loads the rule registry, resolves scope, dispatches adapters, merges results, and builds the coverage report; the tool layer only validates arguments and renders for the model, and the CLI only sets exit status and text or JSON output; each must not carry its own decision logic. Existing repository gates keep their owners; code_lint obtains evidence by referencing their commands and output instead of implementing them again.

### Input contract

```json
{
  "mode": "diff",
  "base": "origin/cli-desktop",
  "files": ["packages/core/feature/src/feature.ts"],
  "rules": ["CL-SKIP-01", "CL-CONFIG-01"]
}
```

`mode` is `diff` or `audit`. `diff` requires `base` and an optional `head`, computes the changed scope from the merge base, and also analyzes referenced or referencing owners and consumers; `audit` checks the whole repository or paths limited by `files`. `rules` is optional and defaults to the mandatory rule set declared by the current repository; rules excluded by selection still enter the coverage report and cannot appear as all passed.

### Output and evidence

```json
{
  "status": "complete",
  "scope": {"mode": "diff", "base": "origin/cli-desktop", "files": ["packages/core/feature/src/feature.ts"]},
  "coverage": [{"rule": "CL-SKIP-01", "state": "ran", "files": 1}],
  "findings": [{
    "rule": "CL-SKIP-01",
    "kind": "violation",
    "severity": "error",
    "location": {"file": "packages/core/feature/src/feature.ts", "line": 93},
    "evidence": "switch declared here; no read site in consumer graph",
    "suggestion": "declare the dependency or remove the switch",
    "confidence": "high",
    "provenance": {"definitionVersion": "1", "adapter": "feature-registry", "command": "..."}
  }],
  "summary": {"violations": 1, "leads": 0}
}
```

Every finding carries the rule ID, kind, severity, file and line, verifiable evidence, fix direction, confidence, and the rule definition version and detection source. When `kind` is `violation`, the evidence must be a reproducible location or command output; when `kind` is `lead`, it gives only the lead and review question, not a violation conclusion. `coverage` reports `ran`, `not-applicable`, `unsupported`, `parse-error`, `timeout`, or `not-selected` with a reason for each applicable rule.

### Diff checks and whole-repository audit

`diff` mode locates findings on changed lines and carries the owner or consumer locations they depend on as evidence; outside the changed scope it reads only supporting evidence and does not count repository-wide existing debt as a new violation. `audit` mode covers the whole repository for trend inventory and false-positive measurement before a rule is admitted. Both modes output the same structure and coverage matrix and differ only in scope resolution.

### Exit and blocking

| Exit code | Condition | Meaning |
|---|---|---|
| 0 | `status` is `complete` and no blocking deterministic violation exists | Pass; `lead` items still need review |
| 1 | A blocking `violation` exists | Hard failure; blocks before delivery and in CI |
| 2 | `status` is not `complete`, or arguments, engine, parsing, timeout, or coverage is missing | Not passed; reports uncovered or error and cannot count as a pass |

### Detection layers

| Detection layer | Allowed output | Evidence requirement | Can block |
|---|---|---|---|
| `deterministic` | `violation` or explicit uncovered | Reproducible AST, symbol, configuration-read, or command evidence | May block by severity when confidence is high and evidence is complete |
| `semantic-lead` | `lead` only | Names the rule, location, related facts, and the question to answer | Does not block; a person or agent reviews and records evidence |

A heuristic hit must not be written as a certain violation. A rule that cannot produce reproducible evidence may only be defined as `semantic-lead` or remain unimplemented; a low-confidence rule hit must not manufacture a block, and "not found" must not impersonate verified.

### The tool itself must not skip silently

Every call returns the complete coverage matrix. An inapplicable language or file type is `not-applicable`; an applicable case the adapter does not support is `unsupported`; parse failure, timeout, non-executed rules, and selection exclusion each record their reason. A tool call that fails on arguments or engine error returns a structured error, and a partially completed report returns `partial` with a non-zero exit; non-execution must never collapse into success. Gates read `status` and the coverage matrix, not only the violation count.

## Workflow and governance

### Workflow and division of labor

| Situation | Use of code_lint | Blocking and review |
|---|---|---|
| While coding | The agent calls the tool on changed files or the diff and fixes issues it introduced by rule ID | Fix deterministic errors first; the agent verifies leads and states the basis |
| Self-check before delivery | Run `diff` mode before commit and use the report as self-check evidence | An error or incomplete coverage blocks delivery; a lead cannot be written as passed |
| Review | The reviewer checks architecture and evolution discipline against the same report, confirming or rejecting leads | Deterministic violations block; a lead needs file location, triggering scenario, and decision evidence |
| CI | The shared CLI checks the change set with `diff`; periodic jobs take inventory with `audit` | Exit code 1 or 2 blocks; leads only enter the review summary |
| Existing checks | typecheck, oxlint, formatting, duplication, tests, and writing_lint keep their flows | No duplicate decisions; each gate stays independent |

| Concern | Existing owner | Relation to code_lint |
|---|---|---|
| Text conventions for non-code documents | `writing_lint` | Not checked; the two share report conventions but have independent rule sets |
| Type errors and compile failures | Compiler and type checker | No duplication; may be cited as evidence sources |
| Syntax style and formatting | Formatter and existing linters | No duplication; no new rules of the same format class |
| Copy-pasted text | Duplication check | Only semantic copying of defaults, allowlists, and decisions, not literal duplicate code |
| Behavioral correctness | Tests and runtime verification | Does not replace tests; a passing test cannot offset a rule violation |
| Architecture and evolution discipline | Reviewers and design rules | Structured carrier for code_lint; deterministic items block, semantic items assist review |

### Rule lifecycle and preventing patch accretion

A new rule must come from recurring real review failures, be written as an invariant independent of one commit or one path, and provide at once its rationale, false-positive boundary, evidence protocol, and invalid/valid examples. An opening made only for one repair cannot become a rule; only a narrowly scoped exception record may cover it. Tightening a rule bumps its version and measures false positives and existing impact against the current code. A deprecated rule keeps its ID and replacement note; reusing an old ID for another purpose is forbidden.

Each rule expresses one invariant and each detection adapter only computes evidence; when a counterexample appears, fix the rule definition or demote to a lead instead of stacking special-case branches into the rule. The rule set is compared periodically with the compiler, type checking, formatting, linters, duplication checks, existing repository gates, and tests; overlaps return to the original owner. Judgment that cannot produce stable evidence stays in semantic review; heuristics do not fabricate certainty.

### Suppression and exceptions

Automatic waivers are not designed. A genuinely inapplicable case must register an exception record with rule ID, scope precise to a symbol or line, reason and evidence for inapplicability, owner, approval date, and review deadline. Scope cannot be the whole repository or an entire language; an expired exception, invalid evidence, or deleted target code makes the gate report an error instead of hanging forever. Selecting a tool subset is not a waiver, and mandatory rules cannot be silently removed through selection parameters.

### MVP and later phases

| Phase | Scope | Completion criterion |
|---|---|---|
| Minimal landing | Rule definitions and coverage-report protocol, deterministic adapters for `CL-SKIP-01`, `CL-CONFIG-01`, and `CL-CONFIG-02`, with `CL-LIVE-01` and `CL-MASK-01` producing only semantic leads | One engine serves the tool and CLI; valid, invalid, and uncovered samples are tested; exit codes match the coverage matrix |
| Expand determinism | Duplicate-declaration detection for `CL-OWNER-01` and known-owner table comparison for `CL-DRIFT-01` | False-positive boundary cases pass; cross-file evidence is reproducible; inventory of existing code does not automatically count as new violations |
| Whole-repository audit and governance | Whole-repository `audit`, exception ledger, rule versions, and downstream overlay selection | CI blocks new deterministic violations and turns red on incomplete coverage; every exception has a deadline and owner |

## Design status and verification boundary

This is design only; no `code_lint` tool, plugin, rule, adapter, CLI, or CI integration is implemented. F1–F7 are rule sources, not landed checks. Only documentation-side pairing, writing-convention, and link checks have run; tool behavior, false-positive rates, and blocking effects must be verified during implementation against the real repository and control samples.
