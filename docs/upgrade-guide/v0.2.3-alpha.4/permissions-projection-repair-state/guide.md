---
kind: upgrade-guide
description: "The permissions Session projection now reports an unpinned Session as custom with needsRepair and omits a missing knob, instead of substituting the deployment defaults."
---

# The permissions projection reports a repair state

English | [中文](guide.zh.md)

## Change

The `permissions` Session projection used the composition's default sandbox mode and approval policy to fill any knob the Session log had not recorded. A reader therefore saw a complete selection (`workspace-write` + `ask`, for example) and a preset name for a Session that had never recorded one, and a failed preset switch compensated by writing those borrowed values as if the Session had chosen them.

The projection now reports only recorded facts. A Session whose log lacks a sandbox or approval knob reports `currentValue: 'custom'`, sets `needsRepair: true`, and omits the missing field; `sandboxMode` and `approvalPolicy` are optional. A failed switch compensates only the knobs the log recorded, so an incomplete Session stays a repair state instead of gaining a fabricated preset identity. The projection state version advances from 3 to 4, so cached projection payloads are discarded and rebuilt.

Affected: clients and SDK consumers that read the `permissions` projection or `permissionPresets.selection`, and any automation that treats `sandboxMode`/`approvalPolicy` as always present. A live Session normally has both knobs, because Agent creation pins them.

## Migration

1. Treat an absent `sandboxMode` or `approvalPolicy` as unknown, not as the deployment default. Read `needsRepair` to decide whether to show a setup state and offer a preset picker.
2. Do not persist or echo a default for a missing knob from the projection; ask the host to create or repair the Session instead.
3. Confirm with a Session created through an Agent: the projection has both fields and `needsRepair: false`. A Session created directly through the Session store reports `custom` with `needsRepair: true` until an Agent pins it.

The [permission-presets subsystem reference](../../../subsystems/permission-presets.md) owns the projection contract.
