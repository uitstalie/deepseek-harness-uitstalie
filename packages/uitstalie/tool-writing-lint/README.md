---
description: "The model-facing writing_lint tool: runs the bundled zero-dependency checker over named files and returns per-file counts and machine-readable hits."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-writing-lint

English | [中文](README.zh.md)

## Summary

`dsh-tool-writing-lint` registers `writing_lint`, running a bundled zero-dependency checker over named non-code documents and returning per-file error, warning, and info counts with machine-readable hits. Markdown, HTML, and plain text pass through; Word, PowerPoint, and Excel OOXML reduce to visible text with `fflate`. Each report also carries the active rules file's complete `prompt_only` rules and enabled `WRITING_RULES.yaml` rules beyond the resident prompt core. Errors do not fail the call: findings still resolve; only invalid arguments, unsupported formats, unreadable documents, an unreadable rule set, or an invalid `prompt_only` field reject. Run it before delivering any non-code document and fix every error.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin next to the tool registry; it injects `tools` and registers one tool for the selecting scope. The `@deepseek-ai/dsh-uitstalie-writing-lint` bundle inserts this row for Web and Desktop profiles; the package also remains loadable directly for a custom composition.

```yaml
- name: '@deepseek-ai/dsh-tool-writing-lint'
```

Call `writing_lint` with `files` (required array of paths), optional `rules` (a `rules.yaml` path; the bundled rule set is the default), and optional `noInfo`. The result carries `totalErrors`, one entry per file with `counts` and `hits`, a `promptOnly` array with the complete `prompt_only` entries of the rules file the checker actually loaded, and a separate `writingRules` block (`status`, `residentCount`, `onDemand`, and `error` when unavailable) that never changes the lint counts or the per-file results. The model-facing text renders `promptOnly` as its own `prompt_only` block after the lint summary and user writing rules; the same rules appear on every successful call regardless of errors, zero hits, `noInfo`, or the per-file twenty-hit summary cap. Custom `rules` deliver that file's `prompt_only` entries verbatim, or an empty list when the file has no such section; an invalid `prompt_only` field rejects explicitly and never falls back to the bundled list.

Supported inputs are Markdown (`.md`, `.markdown`), HTML (`.html`, `.htm`; visible text only, so `script`, `style`, and comments are excluded while the HTML structure and scope checks remain active), plain text (`.txt`), Word (`.docx`), PowerPoint (`.pptx`), and Excel (`.xlsx`). OOXML text is extracted from the main document part, headers, footers, footnotes, and endnotes for Word; slide text for PowerPoint; and used cell text for Excel, then checked as plain text without HTML or Markdown structural rules. Line numbers in a report for an OOXML file refer to the extracted text, and `type` names the checker mode (`html`, `md`, or `text`).

Unsupported extensions, including legacy Word `.doc`, PDF, and any other format not listed above, reject with `ToolArgsError` naming the file and the supported formats; no input is ever read as text merely because its extension is unknown. A corrupt, incomplete, or textless OOXML file rejects with `WRITING_LINT_EXTRACTION_FAILED`. The tool's description carries the delivery rule for every agent; the `@deepseek-ai/dsh-uitstalie-writing-lint` bundle mounts the tool and the `ALWAYS_VISIBLE` preset face keeps it visible under allow-list presets.

Every call reads the current user's `DSH_HOME/personality/WRITING_RULES.yaml` through the rule reader bundled in this package, so file location, parsing, ordering, and the resident limit require no personality plugin or service. A missing file means no extra rules; a present but malformed or oversized file is reported explicitly with `writingRules.status = "unavailable"` and an `error` message, and the summary prints `writing_rules unavailable: ...`. Enabled rules beyond the resident core are listed in `writingRules.onDemand` with id and text so the model can self-check while revising; disabled rules never appear. These rules are free-text hints, not lint checks: no mapping to checker rules is invented, and existing lint hits are unchanged. User writing rules and the bundled `prompt_only` rules are separate channels: a missing or unavailable user file never removes `promptOnly`, the bundled rules never enter `onDemand`, and a rule-file failure never turns into `writingRules.status = "unavailable"`.

The bundled rule set also checks opaque shorthand in reader-facing prose: unexplained all-caps abbreviations and long constants (`shorthand.abbrev`), stage labels (`shorthand.stage`), arrow and math symbols (`shorthand.symbol`), line-leading scheme numbers and consecutive abbreviations (`shorthand.code_line`), and sentences carrying several paths (`shorthand.path_flood`). Code spans and fences, HTML comments/style/script, Markdown tables, and acronyms explained in parentheses are exempt; abbreviation, stage, and compressed-row findings are warnings, while symbol and path findings are informational. The bundled `assets/rules.yaml` declares 17 `prompt_only` rules; `lint-text.mjs` parses them from the same active rules file it checks with, returns them in its `--json` report as `promptOnly`, and the tool delivers all of them in full in every result. They are judgment-only guidance for self-check: they are never machine-checked, are not included in `totalErrors`, per-file `counts`, or `hits`, and are not enforced by a host gate or write hook. The tool description retains the instruction to run the tool before delivery and fix every error as agent discipline, not as a code gate.

The checker ships as `assets/lint-text.mjs` with `assets/rules.yaml`; `src/extract.ts` owns OOXML text extraction, and the tool spawns the checker with the current Node binary and parses its `--json` output. Rule text lives only in the active `rules.yaml`; the tool and its tests keep no second copy of the `prompt_only` list.

## Model Experience

### The lint report

#### What the model sees

The tool returns the structured report and a compact text summary: `totalErrors`, then each file's `counts` and at most twenty non-info `hits`, then an on-demand `writing_rules` line (or the explicit unavailable line) when applicable, then a `prompt_only` block listing every complete `prompt_only` rule from the active `rules.yaml` (or `prompt_only: none in the active rules.yaml`). Hits are already model-facing text from the checker. The tool description tells every agent to run it before delivering any non-code document and to fix every error; dialogue replies are explicitly out of scope.

#### Token effect

Each call runs the checker for the named files and returns only the matching hits, not the file contents; large reports are bounded by the twenty-hit render. Every call also includes all complete `prompt_only` entries of the active rules file, independent of the hit cap.

#### KV Cache effect

The call appends one tool result at the end of the transcript, so it extends the reusable prefix for the next request and consumes no cached tokens.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits describe current behavior.

- **OOXML checks read extracted text** — Word, PowerPoint, and Excel reports use paragraph and cell lines from the extracted text; layout, contrast, rendered overflow, comments, and images remain outside this tool.
- **Legacy Word and PDF are unsupported** — `.doc`, `.pdf`, and unlisted extensions fail explicitly; convert them to a supported format such as `.docx`, `.md`, or `.txt` first.
- **The bundled rules are Chinese writing rules** — English prose is checked only by the rules that apply to its text patterns.
- **User writing rules are not machine-checked** — the on-demand rules from `WRITING_RULES.yaml` are free text returned for model self-check; the checker does not map them to lint checks.
- **Prompt-only rules are not machine-checked or gated** — the `prompt_only` entries from the active `rules.yaml` are returned in full for model self-check and never enter error, warning, or info counts; running the tool before delivery and fixing every error remains an instruction to the agent, not a host-enforced gate.
- **Only the text layer is measurable** — layout, contrast, and rendered overflow remain separate audits.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The tool owns argument validation, format classification, OOXML extraction, the checker spawn, and the report render; the checker and its rule set are assets that a writer edits in place. A rule change therefore ships with the package rather than with a plugin release. `assets/rules.yaml` remains the single source of truth and evolves independently of format support.

</details>
