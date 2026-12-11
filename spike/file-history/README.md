# file-history spike

English | [中文](README.zh.md)

B/C spike: content-defined file history for one workspace, with no git, svn, native binary, or external process.

Chunking follows FastCDC: a seeded 32-bit gear table and a 16-bit mask cut 16 KiB–256 KiB chunks averaging 64 KiB, so edits only change the chunks they touch (`.agents`-free pure TypeScript in `src/chunking.ts`). Each chunk is zstd-compressed through `node:zlib` and stored by SHA-256 under `objects/<sha[0:2]>/<sha>`.

One store per workspace lives at `~/.dsh/workspaces/<id>/history/` and holds `objects/`, `snapshots/`, `index.sqlite`, and `refs/current` (`FileHistoryStore.open`). The SQLite index (`node:sqlite`) records chunk size, stored size, and creation time; a snapshot id is the SHA-256 of its sorted entries, so unchanged content reuses the manifest.

A snapshot manifest records `path`, `size`, `sha256`, `mtime`, and the ordered chunk list for every file. `.git`, `.svn`, `node_modules`, `tmp`, `build`, `dist`, `out`, `.next`, `.cache`, `.turbo`, `.desktop-build`, `coverage`, `__pycache__`, and `.venv` are skipped anywhere in the tree.

Policy for large binaries: a file over 50 MiB whose leading 8 KiB contain a NUL byte is recorded as metadata only (`sha256`, `size`, `mtime`, no chunks), and `restore` refuses it with a clear error instead of writing a truncated file.

Capabilities are `snapshot(dir)`, `diff(a, b)`, `restore(id, {path?, target})`, and `verify(id?)`; `diff` classifies added, modified, deleted, and moved, where a matching SHA under a disappeared path is a move.

Run the tests from the repository root with `pnpm exec vitest run --root spike/file-history`; run the benchmark with `pnpm exec tsx spike/file-history/src/bench.ts <directory>`.

Out of scope for this spike: turn hooks, file watching, cross-session reads, compression/retention policy, and any agent-loop change.
