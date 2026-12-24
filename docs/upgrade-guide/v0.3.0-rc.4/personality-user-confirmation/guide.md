---
kind: upgrade-guide
description: "personality_apply(candidates) now accepts only server-issued candidate ids and a user-run /personality approval instead of hand-written candidates with confirm:true; persona-card gains user-confirmed import/delete commands, settings UI, and the persona_cards tool."
---

# Personality candidate confirmation and persona card import

English | [中文](guide.zh.md)

## Change

`personality_analyze` now returns an opaque `candidateId` issued and stored by the host, bound to the local user, calling session, analysis scope, caller cwd, and full candidate snapshot. The old `personality_apply({ candidates: [...], confirm: true })` form, where the model re-supplied `kind`, `name`, `text`, and `evidence`, is rejected. `candidates` is now an object: `{ action: 'prepare', candidateIds: [...] }` creates a pending proposal and writes nothing; `{ action: 'status', proposalId }` reads its state, approval record, and receipt. A model-supplied boolean or token never approves a proposal. The user must run `/personality show <proposalId>`, `/personality approve <proposalId>`, or `/personality reject <proposalId>` in the owning session. Approval is single-use and digest-bound; evidence is re-verified against the session log before one all-or-nothing, version-guarded batch write. `writingRules` actions and their literal `confirm: true` are unchanged.

Character Card V2/V3 import is a user-facing feature. The persona-card tab of the personality page previews pasted or chosen JSON with real importer warnings, quarantined field names, a will-write summary, content digest, and proposal digest; only its Confirm button records a UI approval, then installs and reloads. `/persona pending|show|approve|reject|cancel` handle proposals owned by the invoking session, and the `persona_cards` agent tool adds `list`, `preview_import`, `preview_delete`, `status`, `pending`, `install`, `delete`, and `reload` without any approval boolean. New files use create-if-absent; replacements and deletes require observed versions/digests; symlinks, path escapes, corrupt files, id collisions, and stale previews are refused. The library root `@deepseek-ai/dsh-persona-card/src/api.ts` exports `serializePersonaFile`, `parsePersonaFile`, guarded file-store operations, and provider reload.

## Migration

1. Update any tool caller or prompt that passes `personality_apply({ candidates: [...], confirm: true })`: call `personality_analyze`, take its `candidateId` values, and call `personality_apply({ candidates: { action: 'prepare', candidateIds: [...] } })`.
2. Show the returned proposal to the user and ask them to run `/personality show <proposalId>` and `/personality approve <proposalId>` (or reject it). Do not attempt to approve from a tool argument.
3. For card imports, use the personality page's Persona card tab or `persona_cards action=preview_import`; after the user approves, `persona_cards action=install` (or `delete` for a delete proposal) installs that exact approved proposal.
4. Confirm the result with `/persona list` and `/persona use <id>`; existing valid hand-written cards remain listed and usable without migration.
