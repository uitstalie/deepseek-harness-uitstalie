---
kind: upgrade-guide
description: "permissions Session 投影现在把未固定的 Session 报告为 custom + needsRepair，并省略缺失的旋钮，而不是代入部署默认值。"
---

# permissions 投影会报告修复状态

[English](guide.md) | 中文

## 变更

`permissions` Session 投影过去使用组合默认的沙箱模式与审批策略补上日志未记录的旋钮。因此读取方会看到一个完整的 selection（例如 `workspace-write` + `ask`）和一个 Session 从未记录过的预设名；预设切换失败时，补偿也会把这些借用的值当作 Session 的选择写入。

现在投影只报告已记录的事实。日志缺少沙箱或审批旋钮的 Session 报告 `currentValue: 'custom'`、`needsRepair: true`，并省略缺失字段；`sandboxMode` 与 `approvalPolicy` 变为可选。失败的切换只补偿日志记录的旋钮，因此不完整的 Session 保持修复状态，而不会获得伪造的预设身份。投影状态版本从 3 升到 4，缓存的投影负载会被丢弃并重建。

受影响：读取 `permissions` 投影或 `permissionPresets.selection` 的客户端与 SDK 消费方，以及把 `sandboxMode`／`approvalPolicy` 当作必然存在的自动化。live Session 通常两个旋钮都存在，因为 Agent 创建时会固定它们。

## 迁移

1. 把缺失的 `sandboxMode` 或 `approvalPolicy` 视为未知，而不是部署默认值。读取 `needsRepair` 决定是否展示设置状态并提供预设选择器。
2. 不要从投影中为缺失的旋钮持久化或回显默认值；应让宿主创建或修复该 Session。
3. 用通过 Agent 创建的 Session 确认：投影包含两个字段且 `needsRepair: false`。直接通过 Session store 创建的 Session 在 Agent 固定之前报告 `custom` 与 `needsRepair: true`。

投影契约见 [permission-presets 子系统参考](../../../subsystems/permission-presets.zh.md)。
