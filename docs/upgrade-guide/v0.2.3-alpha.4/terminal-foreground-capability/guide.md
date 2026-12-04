---
kind: upgrade-guide
description: "Subprocess terminal environments now declare a typed `foreground` capability, and terminal readiness only claims prompt state where the provider reports one."
---

# Subprocess terminal environments declare a foreground capability

English | [中文](guide.zh.md)

## Change

`SubprocessTerminalEnvironment` now requires `foreground`: `SubprocessTerminalForegroundCapability`, either `{ available: true }` or `{ available: false; reason }`. A provider that answers `available: true` returns the process group that currently owns the terminal from `inspectForeground()`; a provider that answers `available: false` returns no group, because the platform can name only the shell.

Windows ConPTY reports the shell as the foreground group, so the sidebar terminal treated a live shell as a prompt-ready one and settled sends before the shell ran the input. `inspectForeground()` no longer invents a group on Windows. The terminal controller publishes the capability as `foregroundCapability` on each browser terminal and agent terminal handle, and the sidebar classifies readiness as `ready`, `not-ready`, or `unknown`: only `ready` settles a send as `stdin_read`, and `unknown` waits on output silence.

Affected: custom `terminalEnvironment()` providers (the field is required, so an implementation that omits it no longer typechecks) and consumers that read terminal readiness; Windows and SSH-to-Windows terminals behave differently, POSIX does not.

## Migration

1. Return the field from your provider's `terminalEnvironment()`:

   ```ts
   const foreground = { available: false as const, reason: 'ConPTY reports only the shell process group' }
   ```

   Use `{ available: true }` only where `inspectForeground()` returns a group distinct from the shell.
2. Typecheck against `@deepseek-ai/dsh-subprocess`; every implementation must answer, so an omission fails the build.
3. On a provider that reports unavailability, confirm an interactive program in a terminal is no longer treated as an idle shell: sends settle after output silence instead of claiming prompt readiness.
4. Confirm POSIX terminals still settle ready sends immediately, and nested foreground programs still show as `not-ready`.
