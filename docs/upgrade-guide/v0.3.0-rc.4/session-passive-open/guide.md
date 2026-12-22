---
kind: upgrade-guide
description: "Opening a historical Session in Web or Desktop no longer resumes its Agent; history reads stay passive until a prompt or another live operation resolves the Agent."
---

# Opening Session history is passive

English | [中文](guide.zh.md)

## Change

The shipped Web and Desktop Client now follows a cold Session without activating its Agent. Opening a historical Session previously resumed an Agent and retained its full scope until the application closed. Prompt, queue edits, model selection, rename, and other operations that need a live Agent resolve it on demand.

The Host `session/follow` request still accepts `activate: true`; integrations that require opening history to resume a cold Agent explicitly keep sending it. Command catalogs are prewarmed only for an Agent the Host already reports as live; opening the slash menu or submitting a command resolves the Agent when needed.

## Migration

1. Code that relied on the Web or Desktop UI opening a Session to store interrupted-turn repair events or resume background work must send a prompt or explicitly resolve the Agent before that work.
2. Integrations calling `session.follow` directly and expecting opening to resume a cold Agent must keep `activate: true` on the request; passive viewers omit it.
3. Verify a cold Session opens its history without adding a live Agent, then send a prompt and confirm the Agent resumes and accepts the turn.
