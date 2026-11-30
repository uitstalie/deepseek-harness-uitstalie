# @deepseek-ai/dsh-tool-writing-lint

English | [中文](README.zh.md)

Model-facing `writing_lint` tool: runs the bundled zero-dependency checker over files and returns per-file counts and machine-readable hits.

## Use this package

Mount the plugin next to the tool registry; it injects `tools` and registers one tool for the selecting scope.

```yaml
- name: '@deepseek-ai/dsh-tool-writing-lint'
```

Call `writing_lint` with `files` (required array of paths), optional `rules` (a `rules.yaml` path; the bundled rule set is the default), and optional `noInfo`. The result carries `totalErrors` and one entry per file with `counts` and `hits`. A report with errors still resolves; only invalid arguments or an unreadable rule set reject.

The checker ships as `assets/lint-text.mjs` with `assets/rules.yaml`; the tool spawns it with the current Node binary and parses its `--json` output, so this package contains no rules and no third-party dependency.

## Model Experience

### What the model sees

The tool returns the structured report and a compact text summary: total errors, then each file's counts and at most twenty non-info hits. Hits are already model-facing text from the checker.

### Token effect

Each call runs the checker for the named files and returns only the matching hits, not the file contents; large reports are bounded by the twenty-hit render.

## Known Limitations

- The checker treats a `--rules <path>` value as another input file, so a custom rule set is served by copying the checker and that file into a temporary directory per call.
- The bundled rules are Chinese writing rules; English prose is checked only by the rules that apply to its text patterns.
- Only the text layer is measurable; layout, contrast, and rendered overflow remain separate audits.
