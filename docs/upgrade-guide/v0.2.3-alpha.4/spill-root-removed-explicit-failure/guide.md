---
kind: upgrade-guide
description: "A spill root removed while the process runs now fails the next spill write with SPILL_ROOT_REMOVED instead of being silently recreated."
---

# A removed spill root fails the write

English | [中文](guide.zh.md)

## Change

When something deleted the spill root after it had been created (an OS temp cleaner or another process), `saveTextFile` recreated the directory with `mkdir` and retried its exclusive open on a loop. The process silently rebuilt a root it no longer owned.

Each process now records an exclusive owner marker, `<root>/.owner-<pid>.json`, when it establishes the root, and verifies that marker before every write. A missing root or marker raises `SpillRootRemovedError` (code `SPILL_ROOT_REMOVED`) naming the root and keeping the filesystem error as `cause`; the root is not recreated. A missing session directory under an intact root is still created. Several processes may share a configured root, each with its own marker, and neither the store nor the startup sweep removes a marker.

Affected: deployments whose spill root can disappear while the process runs — typically a configured `root` under a directory a temp cleaner owns, or the private default root removed by hand or by a cleanup tool. A spill of oversized output for the affected call fails instead of landing in a rebuilt directory.

## Migration

1. Restart the process or reload the spill plugin; construction establishes a fresh root and marker.
2. If the root lives under a directory an external cleaner may remove, point `root` at a location that survives the process lifetime, or accept that spills fail after such a deletion.
3. Confirm the spill root exists and holds `.owner-<pid>.json` for the running process, and run a command whose output spills to verify a successful save.

See the [spill-local contract](../../../../packages/spill/spill-local/README.md) for the marker and cleanup behavior.
