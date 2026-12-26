---
description: "FWK writing lint self-developed built-in plugin bundle: the writing_lint tool and its bundled rules reader, requiring FWK core and no personality dependency."
kind: "package-bundle"
---

# @deepseek-ai/dsh-uitstalie-writing-lint

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-uitstalie-writing-lint` is the FWK writing lint self-developed built-in plugin bundle. Its patch inserts the retained internal `tool-writing-lint` package as one removable plugin and its manifest declares `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`. The internal package registers the `writing_lint` tool, checks named documents with its bundled checker and `rules.yaml`, delivers the active rules file's complete `prompt_only` rules in every result for model self-check, and reads the user's `WRITING_RULES.yaml` through its own bundled reader without requiring the personality plugin. Web and Desktop profiles install and select the bundle by default; Headless, ACP, and SDK profiles do not.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The bundle declares `dsh.bundle.patch` and `dsh.bundle.requires: ["@deepseek-ai/dsh-uitstalie-fwk-core"]`, so it requires FWK core while the tool still needs neither personality nor any other self-developed bundle. Its only bundled dependency is the internal `@deepseek-ai/dsh-tool-writing-lint` package, which keeps the existing `writing_lint` tool and its extract, lint, and tool modules. The readable rule set `assets/rules.yaml` and the zero-dependency checker `assets/lint-text.mjs` travel inside that internal package and are read-only package assets.

Each call reads the user's `$DSH_HOME/personality/WRITING_RULES.yaml` through the reader bundled in `tool-writing-lint`. The reader owns the file location, YAML validation, ordering, the 20-rule resident limit, and the on-demand remainder; the tool does not import the personality package or require its plugin. A missing file means no extra rules, and a malformed or oversized file reports `writingRules.status = "unavailable"` in the tool result.

The same result carries `promptOnly`: the complete texts of the active rules file's `prompt_only` section, parsed by the checker from the same file it checks with and rendered as a separate `prompt_only` block in the model-facing summary. The bundled `assets/rules.yaml` declares 17 entries; a custom `rules` path delivers that file's entries or an empty list when the section is absent, and an invalid `prompt_only` field rejects explicitly. These rules are judgment-only guidance for self-check: they are excluded from error, warning, and info counts, are delivered regardless of errors, zero hits, `noInfo`, the twenty-hit summary cap, or the user's writing-rules state, and are not enforced by a host delivery gate or file-write hook. User writing rules and bundled prompt-only rules are independent: a missing or unavailable user file never removes `promptOnly`, bundled rules never enter `onDemand`, and a rule-file failure is never reported as user rules being unavailable.

The tool has no form or UI data channel, so the bundle registers no `plugins.bundle.config` page and no `settings.section` entry. Its Plugins page is the standard detail page with the enable switch and Remove; Settings keeps no self-developed writing-lint entry. The capability provider map already resolves `writing-lint` and `tool-writing-lint` to this bundle page. Disabling the bundle removes the `tool-writing-lint` row and its tool, and enabling it again restores both.

The bundle declares no cleanup entries below `$DSH_HOME`; the rule assets inside the package are never deletion candidates, and the user's writing materials, `WRITING_RULES.yaml`, personality data, memory, sessions, workspace records, project documents, and other bundles' data are shared or owned elsewhere and never offered for deletion. The Host lists only the bundle's own row overrides in the profile patch and the profile-owned tarball copy under `plugin-packages/` as optional cleanup items, both kept by default. Selecting only the tarball copy removes that copy; reinstalling from the catalog restores the tool.

The source build stages the bundle tarball and its entry in `plugin-packages/bundled-plugins.json`; a source checkout resolves the same bundle as a `link:` workspace directory, and a packaged installation installs it from a profile-owned tarball copy. Existing Web/Desktop profiles gain writing-lint during migration with its required FWK core ordered first, without duplicating an existing dependency or selection.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the internal `tool-writing-lint` package, which registers the `writing_lint` tool and owns its schema, report rendering, bundled prompt-only rule delivery, and bundled rule reader. That package README documents the complete model-visible report and delivery rule.

#### KV Cache effect

None from the bundle itself: the internal tool contributes its fixed schema while the `tool-writing-lint` row is enabled; tool results append after the reusable prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No settings form or dedicated configuration page** — the tool exposes no UI data channel, so the bundle's Plugins page is the standard detail page; writing rules stay in the user's `WRITING_RULES.yaml`.
- **No personality requirement** — the bundle requires FWK core but works with personality disabled or absent; the user's writing-rules file is read when present and never required.
- **Rules assets are read-only** — the checker and `rules.yaml` ship inside the internal package; user writing materials and `$DSH_HOME/personality/WRITING_RULES.yaml` are not bundle-owned cleanup data.
- **Writing-rules optimization remains pending** — changes to `prompt_only` rule content, retrieval, and writing-method redesign belong to the v4.5 pending design item; this bundle delivers the active rules file's `prompt_only` list verbatim and adds no hard delivery gate.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
