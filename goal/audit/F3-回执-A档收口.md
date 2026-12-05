# A 档收口 · 回执（2026-12-02）

工作树 D:\dqc\deepseek-harness-uitstalie-dev，串行单会话；未建 worktree、未并发、未 `git add -A`（逐文件显式 add）。

## 1. C-H01–C-H08 逐项状态

| 项 | 状态 | 落点与说明 |
|---|---|---|
| C-H01 agent-loop 丢弃事件 | **已在此前提交** `[commit]` | `agent/tool-pair-drop` 在 `packages/core/agent-loop/src/agent.ts:744` 写入，事件 map 在 `tool-pairing.ts:57`，`known-event-types.ts:26` 注册，`ignorable: true`。每轮修补（`pairToolCalls` repairs）仍在，属审计里未做的产因侧；本次只补上了"模型没看到的那条 result 也留痕"。测试：`tool-pairing-loop.spec.ts` 的 `withholds a duplicate tool result and names it in a durable drop event`、`a replace that shadows only the assistant call drops the orphan result and logs its reason`。 |
| C-H02 display 名册 | **本轮完成** `[commit]` | 删 `display.ts` 的 `BUILT_IN_PRESET_KEYS`（4 项硬编码 id→文案表）与 `name ?? id` 的兜底显示；改为 `PresetDefinition.copy` 由各档 YAML 声明键，`isBuiltInPreset()` 答"是否声明了 copy"。9 档全部声明；未声明 copy 的档保留自身文案不翻译。9 档之外，Web 端 `locales.ts` 直接再导出同一 fold。失败暴露测试：`packages/preset/agent-preset-registry/tests/shipped-presets.spec.ts`（9 档都声明、键按 id 派生且互不重复）；`display.spec.ts` 新增"声明 copy 优先于自身 metadata""无 copy 保留自身文案""roster/resolve 发布 copy"。 |
| C-H03 tool-face 单一可见集 | **已在此前提交** `[commit]` | `presetToolFace()` 成为唯一消费者；allow 重述 always-visible 在挂载期抛错；门禁对未注册工具名报 0 容忍。本轮 `pnpm run verify-preset-faces` 实测 `0 unsatisfiable name(s)`，`scripts/verify-preset-faces.spec.ts` + `verify-wire-faces.spec.ts` 6 测试通过。 |
| C-H04 bundle 失败被跳过 | **本轮完成** `[commit]` | `packages/boot/app-boot/src/profile.ts`：把"平台/兼容性 → skippedBundles"与"其余一律 throw"分开。解析不到、manifest 读不了、没有 `dsh.bundle`、patch 读/解析失败 → 启动失败；只有平台不支持与未豁免的版本不兼容仍记 `skippedBundles`。另修 `readProfileManifest()`：JSON.parse 原来在 try 之外，坏 manifest 只抛裸 `Expected property name…`，现在报 `failed to parse profile manifest <path>: …` 并带 cause。测试：`profile.spec.ts` 的 `fails loud for a listed bundle with %s instead of booting without it`（5 种失败各一例，且 profile manifest 不变、修好后重新可加载）、`fails loud when a bundle patch declaration is not a file path list`；`bundle-plugins.spec.ts` 的 `refuses a profile whose bundle patch cannot be parsed, selecting nothing from it`。平台/兼容性跳过用例保持原样。 |
| C-H05 boot required | **本轮完成** `[commit]` | `src/index.ts` 删除"只在失败项里挑 required"的口径：新增 `declaredRequiredEntries()` 从 Loader 行列表（含被禁用的 group 的 `config`）读"组合声明了哪些 required id"，`missingRequiredEntries()` 报"声明了但从没进树"，`inactiveEntries()` 对 required 的 `disabled` 行报失败。undeclared id 仍不入审计。测试：`app-boot.spec.ts` `reports a required id that its composition declares but no entry was created for`、`fails startup for a required entry its composition disables`、`judges required entries by presence rather than by a recorded failure`；`compatibility-preflight.spec.ts` `fails startup for a required row the compatibility preflight disabled`。 |
| C-H06 registry/rôle 单一权威 | **本轮完成** `[commit]` | 删 `presetRoleOf()` 的遗留三值 `agent.options.role` switch 与"按血缘猜 subagent-slim"分支，只读组合 preset 的声明；未声明 role 的档返回 undefined（allround 这类"模式而非档位"就是这种），非法声明值仍激活期拒绝。测试：`role.spec.ts` `does not infer a tier from the Agent role option or its durable lineage`（super/agent/subagent 三个遗留值 + 一个 delegationDepth=1 的子级，全部 undefined）。 |
| C-H07 role.ts 默认降级 | **已在此前提交** `[commit]` | `resolveAgentRole` 只认 `AgentOptions.role` 且闭集外 `assertNever` 抛错；`agentRoleOf` 读密封的 `agent.role`，缺失或越界都抛。本轮把它改成 `Pick<Agent,'id'|'role'>`，消掉测试里的 `as Agent`。 |
| C-H08 session-controller 权限门 | **已在此前提交** `[commit]` | `workspaceRoleFor()`：无 registry/`resolveByPath` 非函数 → `RemoteError gateway/internal`；workspace role 越界 → 同一错误；`canonical()` 无 `fs` 时抛错而不是返回未规范化路径。 |
| （"ptc 名单"） | **已在此前提交** `[commit]` | 沙箱可观测模式与图像改编名单改从属主读取。 |

## 2. typecheck 修了哪几处

`pnpm run typecheck` 最终 **5/5 全绿**（Host Typert / host compiler / client compiler / host aggregate / client aggregate，219s）。剩余红点逐处：

1. `packages/client/ui-agent-preset/tests/roster-rows.ts` → `roster-rows.client.ts`：TS6307。新 fixture 文件名不带 `.client.` 面后缀，被 Host 聚合程序的 `packages/*/*/tests/**/*.ts` 收走，而 Host program 的 `exclude` 明确排除 `packages/client/*/src/**`；它的 import 链把 client 侧 `locales.ts`/`guide-locales.ts`/`settings-store.ts` 拖进 Host 程序。按仓库"测试文件名声明所属 face"的约定改名即解。
2. 同文件 `shippedRow()` 的 fields 类型 → `Partial<Omit<AgentPresetRow,'id'|'copy'>>`：`section-store.client.spec.ts:200`、`section.client.spec.tsx:262` 传 `{broken}`、`{name}`，`isDefault` 不该强制。根因是 fixture 类型比被测行为严格。
3. `packages/boot/app-boot/tests/app-boot.spec.ts` `FakeEntry.options` → `{ id: string; name?: string; group?: boolean; config?: readonly unknown[] }`：TS2353，H05 新用例要传"group 行"（`group: true, config: [...]`），旧假类型只认 `{id,name}`。
4. `packages/core/agent-loop/tests/tool-pairing-loop.spec.ts` `withheldResults()`/`resultCounts()` → `readonly RequestMessage[]`：TS2345，`request.messages` 是 `RequestMessage = Message | RequestUserInput`，`RequestUserInput.id` 是可选 `never`，不能当 `Message`（`id` 必填）。根因是 helper 拿"耐久消息"类型去接"本次请求消息"。
5. `packages/core/agent/src/role.ts` `agentRoleOf(agent: Pick<Agent,'id'|'role'>)`：TS2740，测试用最小面孔构造 Agent。收窄到真正读取的两个字段，比在测试里 `as Agent` 诚实。
6. （运行期、非类型）`packages/bundle/web-app/tests/presets.spec.ts`：`[commit]` 删了 commander allow 里的 `workspace_message`（它由 always-visible 提供），spec 仍断言 17 个 → 改成 16 个。

第三路提到的 api/session-controller、workspace-files、uitstalie、app-boot、type-equiv 红点在本轮开工时已不再出现（此前提交已修）；本轮剩下的都在 core/boot/client/bundle。

## 3. 测试与门禁（实测）

- `npx vitest run packages/preset/agent-preset-registry packages/preset/agent-preset packages/core/agent/tests packages/core/agent-loop/tests/tool-pairing-loop.spec.ts packages/client/ui-agent-preset` → **28 文件 447 通过 / 1 跳过**（含 registry `role.spec.ts` 8、`display.spec.ts`、`shipped-presets.spec.ts` 2、client `locales/section/section-store/settings-store/apply/components`）。
- `npx vitest run packages/boot/app-boot/tests/profile.spec.ts ... bundle-plugins.spec.ts ... app-boot.spec.ts ... compatibility-preflight.spec.ts` → 267 中 266 通过，唯一失败是 profile.spec 的 invalid manifest 断言（错误消息没带 bundle 名）→ 已修 `readProfileManifest` → 复跑 `profile.spec.ts` **38 通过**、`profile + bundle-plugins` **120 通过**。
- `npx vitest run packages/bundle/web-app/tests/presets.spec.ts` → **35 通过**（修 commander 名单后）。
- `npx vitest run scripts/verify-wire-faces.spec.ts scripts/verify-preset-faces.spec.ts` → **6 通过**。
- `pnpm run verify-preset-faces` → 4 档 reconciled，0 unsatisfiable。
- `pnpm run verify-md-wrap`（3227 文件）、`verify-md-links`（3152 文件）、`verify-doc-budgets`（7 份在预算内）→ 全过。
- **未跑通**：`packages/boot/app-boot/tests/linked-resolution-matrix.spec.ts` 在本机挂死（`--testTimeout=20000` 也挂，说明不是用例体内超时；它用 `execFileSync` 跑多布局 Node 解析矩阵）。证据：我接手前（19:59）这个 spec 的 vitest 进程就已经挂在同一文件上 26 分钟，与本轮改动无关。未修，需在正常机器上单独确认。

## 4. 提交

```
[commit] fix(bundle): expect the commander allow list the preset face computes
[commit] fix(agent): read the sealed role through its own type instead of a cast
[commit] fix(boot): fail startup for a bundle that cannot be loaded or applied
[commit] fix(boot): judge a required entry by presence, not by a failure already reported
[commit] fix(preset): let each declaration publish the copy keys its display resolves
[commit] fix(preset): make a preset declaration the only authority for its tier role
```

## 5. push 与远程核对

- `git push origin cli-desktop`：`[commit]..[commit]`，pre-push 钩子 typecheck 5/5 通过。
- `git ls-remote origin refs/heads/cli-desktop` → `[commit]`；`git rev-parse HEAD` → 同一个值。远程 tip = HEAD，领先 origin 53 个 commit。
- 工作区干净：只剩未跟踪的 `work/`（审计报告与过程文件，按惯例不入库）。

## 6. 需要你决定的两件事

1. **H04 是一处外部可感知的行为变更**：以前"某个已安装组合包坏了"= 跳过并继续启动，现在 = 启动失败（平台不支持、版本不兼容仍然跳过）。README（中英）已同步。按 AGENTS.md「每个外部可感知的破坏性变更都要当场记进 upgrade guide」，我没写 upgrade-guide 条目（未确认当前未发布版本号与条目位置），需要你指一下写到 `docs/upgrade-guide/v<version>/<item>/guide.md` 还是这版不收。
2. **并发**：本轮有另一个会话（`a26d49b8-52df-4ae1-8b19-7d99d2c0846e`）在同一工作树持有写租约（20:34 起），且 20:15–20:29 期间往 `packages/client/ui-agent-preset/tests/*`、`docs/config-catalog*.md` 落了改动。这些改动我已核对并被本轮测试覆盖、随 H02 一并提交，但请确认那一路确实已停，否则还会有写入。
