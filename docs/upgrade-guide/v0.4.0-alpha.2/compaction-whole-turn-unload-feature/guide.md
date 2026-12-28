---
kind: upgrade-guide
description: "Whole-turn unloading moved from compaction-basic's unload.wholeTurns option to feature.compactionWholeTurnUnload, which requires compactionUnload and workspaceDecisionSeam."
---

# Whole-turn unloading is a feature switch

English | [中文](guide.zh.md)

## Change

The `unload.wholeTurns` key is removed from the `compaction-basic` configuration and is rejected at load as an unknown key. Whole-turn unloading is now controlled by the `feature.compactionWholeTurnUnload` switch (default `true`). That switch requires `feature.compactionUnload` and `feature.workspaceDecisionSeam`; `FeatureService` rejects an enabled switch whose required switch is disabled at load and names all three settings keys with the fix. The compaction engine reads the switches on every unload pass, so a settings replay changes the next pass without restarting the engine. When `feature.compactionWholeTurnUnload` is off, or the `workspaceDecisions` service is absent or cannot answer, whole turns stay whole and ordinary probe results still unload under `unload.toolResults` and `feature.compactionUnload`.

## Migration

1. Remove `unload.wholeTurns` from every profile or plugin override of the `compaction-basic` configuration; keep the other `unload.*` keys.
2. To keep whole-turn unloading enabled, set `feature.compactionWholeTurnUnload: true` together with `feature.compactionUnload: true` and `feature.workspaceDecisionSeam: true` in the `feature` entry. These are the shipped defaults.
3. To disable only whole-turn unloading, set `feature.compactionWholeTurnUnload: false`. If you disable `feature.compactionUnload` or `feature.workspaceDecisionSeam`, also set `feature.compactionWholeTurnUnload: false`, otherwise the `feature` entry fails to load with a message naming `feature.compactionWholeTurnUnload`, `feature.compactionUnload`, and `feature.workspaceDecisionSeam`.
4. Ordinary tool-result unloading remains governed by `unload.toolResults` and `feature.compactionUnload`; it does not require `feature.workspaceDecisionSeam` once whole-turn unloading is off.
