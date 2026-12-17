---
description: "Personality browser settings pages: output-style slots and writing rules backed by the personality Remote namespace."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-personality

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-personality` adds two settings pages for the personality capability: output style and writing rules. The output-style page edits the ordinary and super slots, shows source, missing, and invalid states, and saves through the Host version guard. The writing-rules page lists, adds, edits, deletes, enables, disables, and previews rules; the Host owns limits and validation and reports resident and on-demand rules. Both pages call the controlled `remote.personality` namespace, show stale conflicts explicitly and reload, and never read or write local paths directly.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

Mount the row in the same web-app layer that mounts the `personality` provider. The pages then appear in settings navigation as Output style and Writing rules.

```yaml
- id: ui-personality
  name: '@deepseek-ai/dsh-client-ui-personality'
```

The output-style page edits `tone`, `length`, `leadWithConclusion`, `lists`, and the super slot's `dispatchVoice`; enum choices come from the Host. The writing-rules page edits rule id, text, order, and enabled state. Saving or mutating sends the version read before editing; a stale-version failure reloads the current state and shows a conflict notice instead of overwriting the file.

<a id="understand-the-implementation"></a>

## Understand the implementation

`src/client/index.ts` mounts the `remote.personality` namespace when absent, registers the `settings.output-style` and `settings.writing-rules` dictionaries in all eight languages, and contributes both sections to the `settings.section` seat at orders 200 and 210. The page controllers in `src/client/store.ts` hold view state only; requests and validation belong to the Host, which reports limits and the resident/on-demand split in every rules view. `src/client/OutputStyleSection.tsx` and `src/client/WritingRulesSection.tsx` are presentation only, with every sentence coming from their dictionaries.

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

<a id="dev-note"></a>

### Dev Note

None.
