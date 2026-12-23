---
description: "FWK writing lint self-developed built-in plugin bundle: the writing_lint tool and its bundled rules reader, with no self-developed requirement."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-writing-lint

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-writing-lint` is the FWK writing lint self-developed built-in plugin bundle. Its patch inserts the retained internal `tool-writing-lint` package as one removable plugin with no `dsh.bundle.requires` declaration. The internal package registers the `writing_lint` tool, checks named documents with its bundled checker and `rules.yaml`, and reads the user's `WRITING_RULES.yaml` through its own bundled reader without requiring the personality plugin. Web and Desktop profiles install and select the bundle by default; Headless, ACP, and SDK profiles do not.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The bundle declares `dsh.bundle.patch` and no `dsh.bundle.requires`, so it installs and enables without FWK core, personality, or any other self-developed bundle. Its only bundled dependency is the internal `@deepseek-ai/dsh-tool-writing-lint` package, which keeps the existing `writing_lint` tool and its extract, lint, and tool modules. The readable rule set `assets/rules.yaml` and the zero-dependency checker `assets/lint-text.mjs` travel inside that internal package and are read-only package assets.

Each call reads the user's `$DSH_HOME/personality/WRITING_RULES.yaml` through the reader bundled in `tool-writing-lint`. The reader owns the file location, YAML validation, ordering, the 20-rule resident limit, and the on-demand remainder; the tool does not import the personality package or require its plugin. A missing file means no extra rules, and a malformed or oversized file reports `writingRules.status = "unavailable"` in the tool result.

The tool has no form or UI data channel, so the bundle registers no `plugins.bundle.config` page and no `settings.section` entry. Its Plugins page is the standard detail page with the enable switch and Remove; Settings keeps no self-developed writing-lint entry. The capability provider map already resolves `writing-lint` and `tool-writing-lint` to this bundle page. Disabling the bundle removes the `tool-writing-lint` row and its tool, and enabling it again restores both.

The bundle declares no cleanup entries below `$DSH_HOME`; the rule assets inside the package are never deletion candidates, and the user's writing materials, `WRITING_RULES.yaml`, personality data, memory, sessions, workspace records, project documents, and other bundles' data are shared or owned elsewhere and never offered for deletion. The Host lists only the bundle's own row overrides in the profile patch and the profile-owned tarball copy under `plugin-packages/` as optional cleanup items, both kept by default. Selecting only the tarball copy removes that copy; reinstalling from the catalog restores the tool.

The source build stages the bundle tarball and its entry in `plugin-packages/bundled-plugins.json`; a source checkout resolves the same bundle as a `link:` workspace directory, and a packaged installation installs it from a profile-owned tarball copy. Existing Web/Desktop profiles gain writing-lint during migration after the models, FWK core, token-calculator, home-backup, memory, and personality bundles without duplicating an existing dependency or selection.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the internal `tool-writing-lint` package, which registers the `writing_lint` tool and owns its schema, report rendering, and bundled rule reader. That package README documents the complete model-visible report and delivery rule.

#### KV Cache effect

None from the bundle itself: the internal tool contributes its fixed schema while the `tool-writing-lint` row is enabled; tool results append after the reusable prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No settings form or dedicated configuration page** — the tool exposes no UI data channel, so the bundle's Plugins page is the standard detail page; writing rules stay in the user's `WRITING_RULES.yaml`.
- **No self-developed requirement** — the bundle works without FWK core or personality; the user's writing-rules file is read when present and never required.
- **Rules assets are read-only** — the checker and `rules.yaml` ship inside the internal package; user writing materials and `$DSH_HOME/personality/WRITING_RULES.yaml` are not bundle-owned cleanup data.
- **Writing-rules optimization remains pending** — the `prompt_only` rule changes, retrieval, and writing-method redesign belong to the v4.5 pending design item and are not implemented by this externalization.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
