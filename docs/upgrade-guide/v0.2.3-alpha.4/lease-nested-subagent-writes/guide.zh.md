---
kind: upgrade-guide
description: "子代理写入改为在祖先 Session 的工作区写租约内执行，不再排在启动它的调用之后。"
---

# 子代理写入在祖先的工作区租约内执行

[English](guide.md) | 中文

## 变更

工作区写租约按检出串行化写类工具调用，未知工具一律视为写，未持租约的 Session 调用会排队。于是工作流子代理的 `structured_output` 排在启动它的 `ralph` 调用之后：父调用等子结果，子调用等父租约，`tools/execute` 永不结算。

现在，若一个写类调用所属 Session 的某个祖先在同一进程内持有租约，该调用就在这份持有内执行。嵌套写入发生在祖先的工具调用内部，再次申请只会等自己。无关 Session 仍按到达顺序排队，`WORKSPACE_LEASE_QUEUE_TIMEOUT` 对它们依然生效。

受影响：挂载 `@deepseek-ai/dsh-workspace-tools` 并运行子代理或工作流的组合，以及读取 `$DSH_HOME/logs/workspace-lease.jsonl` 或检出目录 `lease-queue.json` 的工具。

## 迁移

1. 升级该包即可，无需修改配置或 profile。
2. 运行一个子代理或工作流任务，让子调用在父工具调用尚未结束时写入；它应当直接完成，而不是等待租约。
3. 确认该嵌套调用没有在 `$DSH_HOME/logs/workspace-lease.jsonl` 留下排队记录，且无关 Session 仍按到达顺序获取与释放。
4. 注意把 Agent 跑在多个进程里的宿主：祖先判断按进程生效，另一个进程中的嵌套调用仍会排队。
