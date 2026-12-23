---
description: "Personality bundle page: output-style slots, writing rules, and persona-card configuration on the Plugins page."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-personality

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-personality` registers the personality bundle page on the Plugins page: one `plugins.bundle.config` page keyed by `@deepseek-ai/dsh-uitstalie-personality` with three tab panels for output style, writing rules, and the persona-card configuration. The output-style panel edits the ordinary and super slots, shows source, missing, and invalid states, and saves through the Host version guard. The writing-rules panel lists, adds, edits, deletes, enables, disables, and previews rules; the Host owns limits and validation and reports resident and on-demand rules. The persona-card panel edits the volatile `active` and `maxBytes` fields of the `persona-card` row through the shared `configForms` form. The output-style and writing-rules panels call the controlled `remote.personality` namespace, show stale conflicts explicitly and reload, and never read or write local paths directly; every panel keeps its own draft and save controls and drops staged edits when the page is left.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

Mount the row in the bundled personality bundle patch beside the `personality` and `persona-card` providers. The page then appears on the personality bundle's Plugins detail page; Settings keeps no self-developed output-style or writing-rules entry.

```yaml
- id: ui-personality
  name: '@deepseek-ai/dsh-client-ui-personality'
```

The output-style panel edits `tone`, `length`, `leadWithConclusion`, `lists`, and the super slot's `dispatchVoice`; enum choices come from the Host. The writing-rules panel edits rule id, text, order, and enabled state. Saving or mutating sends the version read before editing; a stale-version failure reloads the current state and shows a conflict notice instead of overwriting the file. The persona-card panel edits `active` and `maxBytes` and clears an override with empty text; the personality row's `name` and `outputStyleLinks` stay YAML-only. Switching tabs preserves each panel's draft, and leaving the page discards staged edits.

<a id="understand-the-implementation"></a>

## Understand the implementation

`src/client/index.ts` mounts the `remote.personality` namespace when absent, registers the `settings.output-style`, `settings.writing-rules`, and `settings.persona-card` dictionaries in all eight languages, and contributes one `plugins.bundle.config` page keyed by `PERSONALITY_BUNDLE_PACKAGE`; it registers no `settings.section`. `src/client/PersonalityBundlePage.tsx` renders the three tab panels from that one registration. The page controllers in `src/client/store.ts` and `src/client/settings.ts` hold view state only; requests and validation belong to the Host, which reports limits and the resident/on-demand split in every rules view. `src/client/OutputStyleSection.tsx`, `src/client/WritingRulesSection.tsx`, and `src/client/PersonaCardSection.tsx` are presentation only, with every sentence coming from their dictionaries.

<a id="model-experience"></a>

## Model Experience

None, as nothing here reaches a model directly: the pages only call `remote.personality`, and the personality provider owns every prompt section, tool schema, and model-visible rule write.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Corrupt files are read-only here** — a file that cannot be parsed shows its Host error and refuses saves until the file is repaired on disk.
- **Style entries are not edited here** — concrete `style` entries live in `PERSONALITY.md`; the output-style page edits the two YAML slots only.
- **Writes refresh only the page state** — like the tools, a saved file reaches active agents when they are reassembled; the pages do not push prompt refreshes to live agents.
- **The persona card stays off by default** — the `persona-card` row keeps `enabledByDefault: false`; the form only edits its volatile `active` card id and byte budget, and card files remain managed outside this page.

<a id="dev-note"></a>

### Dev Note

None.
