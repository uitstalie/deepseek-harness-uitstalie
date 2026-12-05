# N-1 拉闸级联 — 回执

Commit: `[commit]` on `cli-desktop`
Push: `git push origin cli-desktop` → `[commit]..[commit]`
ls-remote: `[commit] refs/heads/cli-desktop` (与本地一致)

## 改了什么（文件与角色）

| 文件 | 角色 |
| --- | --- |
| `packages/core/agent/src/runtime-types.ts` | 声明新事件 `agent/cancel`（`{agent, cause}`，emit、agent 作用域）；公开 API 追加项 |
| `packages/core/agent-loop/src/agent.ts` | `ReactLoopAgent.cancel()` 在 abort 前发布 `agent/cancel`；idle 也发布 |
| `packages/subagent/subagent/src/manager.ts` | 取消事务：按创建祖先选中所有后代 activation、abort 在途 start、等 settled、grace 超时强杀并报 `ACTIVATION_TEARDOWN_FAILED`；显式 dispose 与根 scope 卸载 await；根 scope 清理 effect；root cleanup detach |
| `packages/subagent/subagent/src/index.ts` | `cancelGraceMs` 配置（默认 10000）；interrupt 契约更新；manager 注入 grace |
| `packages/jobs/jobs/src/cancel-admission.ts` + `index.ts` | job registry 接缝监听 `agent/cancel`，kill owner 的 running job（reason `cancelled with the owner's turn`）；hook/disposed 跳过 |
| `packages/uitstalie/workspace-tools/src/sessions.ts` | `stop` 在主 turn 空闲但 activity 仍报 subagent/job/turn 时也发 cancel；`wasRunning`/render 如实区分 |
| `docs/config-catalog.md(.zh)` | 生成器写入 `cancelGraceMs` |
| `docs/subsystems/core.md` | 手写 `agent/cancel` 契约段 |
| 各 README（agent-loop/subagent/jobs/workspace-tools） | 取消作用域、配置、stop 语义 |

## 入口清单（统一到 agent.cancel → agent/cancel）

1. `workspace_sessions.stop` → `cancelSession` → `SessionController.cancel`（remote）→ `commands.cancel` → `agent.cancel({kind:'user'}, {keepInbox:true})`。
   主 turn 已结束但仍有 subagent/job：`stop` 通过 `workspace/session-activity` 判定后仍发 cancel。
2. `workspace_sessions.abort` → 同一 `cancelSession`，随后 admitted follow-up。
3. 客户端 Stop：普通会话 → `Session.cancel()` → `session.cancel` → 同一 `commands.cancel`；subagent 地址 → `subagents.interruptByUser` → manager.interrupt → `child.cancel` → 事件。
4. 会话卸载/显式释放：`AgentHandle.dispose()` → agent teardown `cancel({kind:'disposed'})`；subagent 根 scope 清理 effect 与 `agent/disposed` 都触发并等待同一取消事务；`activation.dispose()` → `finishDisposal(stop=true)` 先起事务再 await。
5. 其他显式取消：ACP/SDK/IM/goal 等调用 `agent.cancel(...)` 都落同一事件。
6. 正常 turn 结束：不发布事件 → 子 agent 与后台 job 继续（`wait_agent` 保留）。

## 测试（新增/更新）

新增 `packages/subagent/subagent/tests/cancellation.spec.ts`：
- `settles direct and nested subagents as aborted when the parent turn is cancelled`（父 turn 运行中取消 → 直接子、嵌套孙 result 均 `aborted`，Agent 全部离场，父 `turn/end` 为 aborted）
- `refuses a subagent start that was admitted when its parent is cancelled`（spawn 在途 → `CANCELLED`，无 agent 残留）
- `leaves an already completed child completed when the parent is cancelled later`（完成后取消不扰动）
- `keeps a running child alive after an ordinary parent turn ends`（正常结束不发事件、子仍 running、无 `subagent/end`）
- `awaits nested descendant teardown when one activation is disposed`（dispose 等到孙 settled）

新增 jobs-local 3 条：owner cancel kill running job、hook 不 kill、已 stopping 不重复 kill。
新增 external-lifecycle 1 条：parent cancel → external run dispose + result aborted。
新增 workspace-tools 1 条：stop 在主 turn 空闲但有 owned activity 时仍发 cancel。
更新旧语义测试：interrupt 现在级联后代；单 activation / 中间 creator 的 dispose 现在等后代；SDK shutdown 在祖先 interrupt 下只 park 最深成员；`job_output` wait 的 owner cancel 现在 kill job；factory/unload 与 root 卸载的等待关系。

## 无残留证明

- `child.result` / `grandchild.result` 在 `stop`/cancel 后 resolve 为 `stopReason: 'aborted'`，且 `ctx.agents.get(id)` 为 undefined（级联 dispose 完成）。
- 显式 `activation.dispose()` / 根 `AgentHandle.dispose()` 在返回前 await 取消事务（`cancelGraceMs` 上界；超时强杀并抛 `ACTIVATION_TEARDOWN_FAILED`，根清理只有在仍有 resident 后代时才外抛）。
- job：owner cancel 后 job 进入 `stopping` → `killed`，producer `cancel` 被调用一次；owner 卸载路径仍由 owner scope cleanup 等 `settled`。
- external：run 的 abort signal 被触发，`run.dispose()` 调用一次，result 为 aborted。

## 校验

- `pnpm run typecheck`：绿。
- 受影响包 vitest：`packages/subagent`、`packages/jobs`、`packages/uitstalie/workspace-tools`、`packages/sdk/server`、`packages/acp/acp`、`packages/goal`、`packages/compaction`、`packages/bundle/headless` 全绿；仅 `schedule-tools.spec.ts`、`model-selection-settings.spec.ts`、`cancel.spec.ts`、`loop.spec.ts`、`client-apply.client.spec.ts`、`session-projections.host.spec.ts` 失败，均已用 `git stash` 在 baseline `[commit]` 复现同样失败（非本改动引入）。
- `verify-doc-budgets`、`verify-md-wrap`：绿。
- `pnpm run test:docs` / `doc-sync`：基线即红（与本改动无关）：`gen-cordis-catalog` 因 `TurnStoppingDecision`、`CatalogOrigin`、`ModelsDevCatalog` 未分类 + `ctx.sessions.list` / `ctx.tools.schemas` / `ctx.tools.resolve` 缺 `@returns`/`@param` 而无法运行；`verify-type-equiv` 的 `Agent` 块、多个 uitstalie README Summary/Model Experience、`work/` 下仓库外引用同样在基线失败。因此 `docs/event-producer-consumer.md` 与子系统生成事件表未重新生成；新事件已在 JSDoc、README、`docs/subsystems/core.md` 手写落地，`cancelGraceMs` 已写入生成的 config catalog。
- 新增公开面均为 additive：`agent/cancel` 事件、`cancelGraceMs` 配置；无持久化格式/签名变更，未因此停下。
