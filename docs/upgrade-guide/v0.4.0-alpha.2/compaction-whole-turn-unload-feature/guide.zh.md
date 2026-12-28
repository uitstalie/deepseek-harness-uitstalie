---
kind: upgrade-guide
description: "整轮卸载从 compaction-basic 的 unload.wholeTurns 选项迁到 feature.compactionWholeTurnUnload 开关，并要求同时启用 compactionUnload 与 workspaceDecisionSeam。"
---

# 整轮卸载改为特性开关

[English](guide.md) | 中文

## 变更

`compaction-basic` 配置中的 `unload.wholeTurns` 键已删除，加载时会被当作未知键拒绝。整轮卸载现在由 `feature.compactionWholeTurnUnload` 开关控制（默认 `true`）。该开关要求同时启用 `feature.compactionUnload` 与 `feature.workspaceDecisionSeam`；`FeatureService` 在加载期拒绝依赖未启用的开关，错误会点名三个 settings 键并给出修复动作。压缩引擎在每次卸载时读取开关，因此 settings 重放后无需重启引擎即可改变下一次卸载。关闭 `feature.compactionWholeTurnUnload`，或 `workspaceDecisions` 服务缺失、无法作答时，整轮保持完整，普通 probe 结果仍按 `unload.toolResults` 与 `feature.compactionUnload` 卸载。

## 迁移

1. 从所有 profile 或插件对 `compaction-basic` 配置的覆盖中删除 `unload.wholeTurns`，保留其他 `unload.*` 键。
2. 要保持整轮卸载，在 `feature` 条目中同时设置 `feature.compactionWholeTurnUnload: true`、`feature.compactionUnload: true` 与 `feature.workspaceDecisionSeam: true`。这些是发行版默认值。
3. 只想关闭整轮卸载时，设置 `feature.compactionWholeTurnUnload: false`。如果关闭 `feature.compactionUnload` 或 `feature.workspaceDecisionSeam`，也要把 `feature.compactionWholeTurnUnload` 设为 `false`，否则 `feature` 条目会加载失败，错误会点名 `feature.compactionWholeTurnUnload`、`feature.compactionUnload` 与 `feature.workspaceDecisionSeam`。
4. 普通工具结果卸载仍由 `unload.toolResults` 与 `feature.compactionUnload` 控制；关闭整轮卸载后它不依赖 `feature.workspaceDecisionSeam`。
