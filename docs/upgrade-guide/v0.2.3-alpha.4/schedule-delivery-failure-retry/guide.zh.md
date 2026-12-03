---
kind: upgrade-guide
description: "失败的定时 schedule 投递现在会存储 lastDeliveryFailure 与明确的重试点（schedule 域 v3），而不是只记日志并保持到期。"
---

# 失败的 schedule 投递会存储重试点

[English](guide.md) | 中文

## 变更

未提交回执的定时投递过去只记一条警告并让任务保持到期，于是下一次驱动会立即重试，用户与模型都看不到失败。现在存储的任务带有可选的 `lastDeliveryFailure: { failedAt, reason, nextAttemptAt }`。失败通过 `catalog`、`list` 与 `view`（以及 `schedule_*` 工具）可见，而重试点就是全部重试义务：计时器在此时点之前不尝试，循环任务先重试失败的那次发生再前进，成功投递会清除该字段。重试失败会存储更晚的时点；不存在其他重试循环。`status` 含义不变。

schedule 域现在为版本 3，`compatibleVersions: [1, 2]`。版本 1 与版本 2 的行原地读取且不写入；下一次编辑或投递会写入版本 3。旧 harness（版本 2 schema，严格解码）会以 `version-mismatch` 拒绝版本 3 单元，而不是把它当作无效记录。

新增受校验的 Config 键 `deliveryRetrySeconds`（整数，默认 60），设定失败到重试点之间的延迟。

受影响：存储的 schedule 任务及其读取模型；回滚到此次变更之前构建的 harness 会拒绝已升级的 schedule 单元。

## 迁移

1. 升级运行时。已有的版本 1、2 schedule 行原样打开；下一次编辑或投递会把该行重写为版本 3。
2. 当 60 秒不是该部署合适的退避时，在 schedule 插件配置中设置 `deliveryRetrySeconds`。
3. 投递失败后，通过 `schedule_view` 或 `schedule_list`（或 `catalog`）读取任务：`lastDeliveryFailure.failedAt` 点名失败时间，`reason` 是有界原因，`nextAttemptAt` 是下一次尝试的时点。重启会沿用该存储时点，不重新计算。
4. 确认成功的重试会清除 `lastDeliveryFailure`；持续失败的任务在每次失败后显示更晚的 `nextAttemptAt`。

重试与恢复语义见 [schedule 契约](../../../../packages/schedule/schedule/README.zh.md)。
