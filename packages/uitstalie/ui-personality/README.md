---
description: "Personality bundle page: output-style slots, writing rules, and persona-card configuration on the Plugins page."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-personality

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-personality` registers the personality bundle page on the Plugins page: one `plugins.bundle.config` page keyed by `@deepseek-ai/dsh-uitstalie-personality` with three tab panels. The output-style panel edits the ordinary and super slots through the version-guarded `remote.personality` namespace. The writing-rules panel lists, adds, edits, deletes, enables, disables, and previews rules; the Host owns validation and limits. The persona-card panel edits the volatile `enabled`, `active`, and `maxBytes` fields of the `persona-card` row through `configForms`, and also hosts the persona card import/delete block: choose or paste Character Card V2/V3 JSON, review the host's real warnings, quarantine names, content summary and digests, then click Confirm to record a settings-page approval and install the approved proposal through guarded file writes and a provider reload. Every panel keeps its own draft and save controls and drops staged edits on leave.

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

The output-style panel edits `tone`, `length`, `leadWithConclusion`, `lists`, and the super slot's `dispatchVoice`; enum choices come from the Host. The writing-rules panel edits rule id, text, order, and enabled state. Saving or mutating sends the version read before editing; a stale-version failure reloads the current state and shows a conflict notice instead of overwriting the file. The persona-card panel edits `active` and `maxBytes` and clears an override with empty text; the personality row's `name` and `outputStyleLinks` stay YAML-only. The import/delete block previews with zero disk writes, shows the actual warnings, quarantined field names, will-write summary, content digest and proposal digest, and only its Confirm button records the UI approval before installing; Cancel rejects without writing. Pending proposals for the page's own previews and agent-created proposals can be reviewed and confirmed here. Switching tabs preserves each panel's draft, and leaving the page discards staged edits.

<a id="understand-the-implementation"></a>

## Understand the implementation

`src/client/index.ts` mounts the `remote.personality` namespace when absent, registers the `settings.output-style`, `settings.writing-rules`, `settings.persona-card`, and `settings.persona-import` dictionaries (the last ships English and Chinese copy and reuses English for the other six locale slots), and contributes one `plugins.bundle.config` page keyed by `PERSONALITY_BUNDLE_PACKAGE`; it registers no `settings.section`. `src/client/PersonalityBundlePage.tsx` renders the three tab panels from that one registration. The page controllers in `src/client/store.ts`, `src/client/settings.ts`, and `src/client/persona-import.ts` hold view state only; requests and validation belong to the Host, which reports limits and the resident/on-demand split in every rules view. `src/client/OutputStyleSection.tsx`, `src/client/WritingRulesSection.tsx`, `src/client/PersonaCardSection.tsx`, and `src/client/PersonaImportSection.tsx` are presentation only, with every sentence coming from their dictionaries. The import controller calls `remote.personality.listPersonaCards`, `listPersonaCardProposals`, `previewPersonaCardImport`, `previewPersonaCardDelete`, `approvePersonaCardProposal`, `rejectPersonaCardProposal`, `installPersonaCardProposal`, and `reloadPersonaCards`; confirmation always approves first and then installs the same proposal id.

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
- **The persona card stays off by default** — the `persona-card` row's own volatile `enabled` option defaults to `false`; the form edits that option together with the volatile `active` card id and byte budget, while the import/delete block manages card files through guarded host proposals. Enabling it here is the only user switch for the persona contribution; the organizer has no capability gate. Import supports V2/V3 JSON only (no PNG/CharX), and the import/delete dictionary has Chinese and English copy; the other six locales show the English copy.

<a id="dev-note"></a>

### Dev Note

None.
