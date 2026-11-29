# Windows acceptance (unsigned build)

English | [中文](windows-acceptance.zh.md)

This checklist validates the Windows desktop build, including the four desktop notification classes, without cross-compiling: build and install on a Windows x64 machine and record the result of each item. It is a documentation deliverable; the build is not produced or signed by the agent that wrote it.

## 1. Prerequisites

- Windows 10 1809 or later, or Windows 11, x64.
- Node.js `^24.22.3 || >=26.13.1` (the repository `engines` range).
- pnpm `12.21.0`, the version pinned by the repository `packageManager` field.
- From the repository root, run `pnpm install`.
- Visual Studio 2022 Build Tools with the "Desktop development with C++" workload (MSVC v143 and the Windows 11 SDK). `package:win:x64:unsigned` compiles the three `apps/desktop/native/shared-texture` Node-API addons with MSVC, so the workload is required even though the JavaScript dependencies are prebuilt.
- Code signing is not required; an unsigned build installs and runs with SmartScreen warnings. No `DSH_DESKTOP_APP_ID` is needed because the packaging default comes from the application manifest (see §2).

## 2. Packaging

```powershell
pnpm --dir apps/desktop run package:win:x64:unsigned
```

The command runs `tsx scripts/package-target.ts win-x64 --unsigned`. The first run downloads the Electron, NSIS, and winCodeSign caches; later runs reuse the shared cache unless `DSH_DESKTOP_PACKAGE_CACHE_DIR` points elsewhere.

The application identifier resolves from one source. `DSH_DESKTOP_APP_ID` overrides it for a release; when the variable is unset, electron-builder reads `desktop.appId` from `apps/desktop/package.json` (`com.deepseek.harness.desktop`) and writes the final value into the packaged manifest as `dshDesktopAppId`. The main process reads that manifest value and passes it to `app.setAppUserModelId`, so the toast identity always matches the installed shortcut.

The unsigned artifacts are written to `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/`. The NSIS installer in that directory is the artifact under test.

## 3. Install and check the AUMID

- Run the installer from the artifact directory and finish the installation for the current user; note the installation directory.
- Query the Start menu entry and its AppUserModelID:

```powershell
Get-StartApps | Where-Object { $_.Name -like '*DeepSeek*' }
```

The AppID column must equal `com.deepseek.harness.desktop` (or the release value of `DSH_DESKTOP_APP_ID` when that variable was set for the build). A different value means toasts will not be grouped or shown for this installation; rebuild from this repository rather than editing the shortcut.

If the Start menu entry is missing, launch the installed application once so the shortcut is created, then repeat the query.

## 4. Acceptance checklist

| # | Item | Trigger | Expected |
|---:|---|---|---|
| 1 | Turn complete | In a workspace session, send a prompt that runs one tool call and finishes the turn; keep the window behind another application. | A "Turn complete" toast appears; its body names the session id. |
| 2 | Approval needed | Set the approval policy to ask, then run a command that needs approval. | A "Needs your input" toast appears before the approval is answered. |
| 3 | Question needed | Ask the agent to call `ask_user_question` and wait for the answer. | A "Needs your input" toast appears while the question is open. |
| 4 | Cross-session message | From another session or workspace, dispatch a task or send a `workspace_message` to the observed session. | A "New workspace message" toast appears with the task and session ids. |
| 5 | Failure | Force a turn to end in error, for example by routing the next request to a provider that rejects it. | A "Task failed" toast appears. |
| 6 | Subagent silent | Dispatch a subagent task and let it finish while the parent session stays open. | No toast for the subagent completion; only the parent turn-end rules apply. |
| 7 | Click routing | Minimize or hide the window, then click a toast. | The window is restored and focused. Session jump is not wired yet; see §5. |
| 8 | Focus suppression | Keep the main window focused, then trigger an enabled event. | No toast appears while the window has focus. |
| 9 | 30-second merge | Trigger two enabled events for the same task or session within 30 seconds. | Only the first toast appears; the second is suppressed. |
| 10 | Master switch | Open Settings → General → Notifications and turn the master switch off; trigger a turn end; restart the application. | No toasts while off, including after the restart. |
| 11 | Category switches | Turn off one category (turn complete, needs input, cross-session, failure), trigger that event and another category. | The disabled category stays silent and the other category still notifies. |
| 12 | Tray icon | Close the window to the tray and click the tray icon. | The window is shown and focused; the tray icon persists for the whole run. |

## 5. Known limitations

- The build is unsigned, so SmartScreen shows "Windows protected your PC" and requires More info → Run anyway.
- Microsoft Defender may hold the first launch or block network access for the unsigned installer; allow the file and retry.
- The notification settings copy is translated for English and Chinese only; the other six client locales fall back to English.
- A toast click restores and focuses the window, but the session jump is not wired yet in the renderer.
- Cross-session notification detection uses the `[workspace_message]` and `[task-report]` message prefixes, so a message without either prefix is not classified.
- These items were not executed on real Windows hardware by the authoring agent; this document is the acceptance script, and the pass/fail record belongs to the person accepting the release.
