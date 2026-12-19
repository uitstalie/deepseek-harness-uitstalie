# v4.5 设计（占位）

[English](README.md) | 中文

> 状态：待设计｜2026-12-18｜渐进披露（progressive disclosure）方向，由 v4 01 卸载实测引出；具体设计未定，不在 v4 本轮实现。

## 优化项

暂缓到 v4.5 评估的事项。在此登记既不改 v4 结论，也不改当前工具面。

### 意图检查工具的必要性

- 状态：待评估｜2026-12-19｜两工具保持原样挂载，本轮不移除。
- 待评估：`intent_check` 与 `intent_heuristic` 是否有必要保留，依据其声明成本与实际使用判断。
- 实测依据（2026-12-19）：super 会话 77 轮次、404 次工具调用中，`intent_check` 调用 1 次、`intent_heuristic` 调用 0 次；写本项时复读会话日志为 79 轮次、416 次工具调用，两项计数不变。`$DSH_HOME/data/agent-loop/intent-heuristics.json` 不存在，没有已学习条目。两个工具声明约 672 token（`intent_heuristic` 486、`intent_check` 186），约占 commander ~9,596 token 工具面的 7%。
- 耦合关系：除 `intent_heuristic` 自身的管理动作外，其条目只被 `intent_check` 读取。将来移除宜成对移除两个工具，并保留静态的提问纪律提示段。
- 决定：2026-12-19 用户决定，意图工具先保留，本轮不移除；把「意图检查工具的必要性」登记为 v4.5 优化项待评估。
- 与 v4 的关系：v4 差距计数保持高 1 / 中 6 / 低 5 共 12 项；本项不改变该计数。
