---
description: "The model-facing writing_lint tool: runs the bundled zero-dependency checker over named files and returns per-file counts and machine-readable hits."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-writing-lint

English | [中文](README.zh.md)

## Summary

`dsh-tool-writing-lint` registers the `writing_lint` tool, which runs the bundled zero-dependency checker over the files a caller names and returns per-file error, warning, and info counts with machine-readable hits. The checker ships inside the package with its rule set, so the tool needs no third-party dependency and no network. Errors do not fail the call: a report with findings still resolves, and only invalid arguments or an unreadable rule set reject.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin next to the tool registry; it injects `tools` and registers one tool for the selecting scope.

```yaml
- name: '@deepseek-ai/dsh-tool-writing-lint'
```

Call `writing_lint` with `files` (required array of paths), optional `rules` (a `rules.yaml` path; the bundled rule set is the default), and optional `noInfo`. The result carries `totalErrors` and one entry per file with `counts` and `hits`.

The checker ships as `assets/lint-text.mjs` with `assets/rules.yaml`; the tool spawns it with the current Node binary and parses its `--json` output, so this package contains no rules and no third-party dependency.

## Model Experience

### The lint report

#### What the model sees

The tool returns the structured report and a compact text summary: `totalErrors`, then each file's `counts` and at most twenty non-info `hits`. Hits are already model-facing text from the checker.

#### Token effect

Each call runs the checker for the named files and returns only the matching hits, not the file contents; large reports are bounded by the twenty-hit render.

#### KV Cache effect

The call appends one tool result at the end of the transcript, so it extends the reusable prefix for the next request and consumes no cached tokens.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits describe current behavior.

- **A custom rule set is copied per call** — the checker treats a `--rules <path>` value as another input file, so a custom rule set is served by copying the checker and that file into a temporary directory per call.
- **The bundled rules are Chinese writing rules** — English prose is checked only by the rules that apply to its text patterns.
- **Only the text layer is measurable** — layout, contrast, and rendered overflow remain separate audits.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The tool owns argument validation, the checker spawn, and the report render; the checker and its rule set are assets that a writer edits in place. A rule change therefore ships with the package rather than with a plugin release.

</details>
