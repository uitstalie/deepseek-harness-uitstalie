# 兜底代码审计 · 第 1 线：会话与提示词核心

判据：一段代码如果明显是为兜住某个问题而存在（让结果看起来对、让流程继续、让报错消失、让输出可读），就标记它，并指认它掩盖的真实问题。

范围：`packages/core`、`packages/llm`、`packages/session`、`packages/context`、`packages/compaction`、`packages/preset`、`packages/bundle`、`packages/api`、`packages/boot` 的 `src`。只读审计，未改任何代码、未跑构建、未 commit。

总数 **84** 条：高置信 27、中置信 45、低置信 12。

---

## 高置信（27 条）

### H01 · `packages/core/agent-loop/src/agent.ts:733`
```ts
const paired = pairToolCalls(boundaryMessages)
if (paired.repairs.length > 0) {
```
- 兜的是：每次 provider 请求前用合成的错误 tool 结果补齐未应答的 `tool_call`，并丢弃孤儿/重复 result，让严格配对的 provider 校验通过、这一轮照发。
- 掩盖：`tool-pairing.ts:2-20` 自陈四个产因（surface replace 删掉 result、压缩边界留半个配对、崩溃恢复没提交 closer、notice 插在 call 与 result 之间），一个都没修，且"下一轮还会看到同一缺口"，即每轮都在修同一个上游 bug。更硬的是丢弃路径 `agent.ts:744-750`：`paired.dropped` 只写进程内 `logger.warn`，不写 Session 事件，请求里少了一条真实工具结果而日志仍保有它，直接违反"Model-visible ⟺ logged"，离线回放无法重建这次请求投喂了什么（repairs 反而落了 `agent/tool-pair-repair`，且带 `ignorable: true`）。
- 根因：产因侧——`dsh-session` 的 `replace` surfaceOp、compaction 边界、agent-loop 的 notice 插入要保证 call/result 原子性；请求层若保留修复，`dropped` 必须与 repairs 一样落事件。

### H02 · `packages/preset/agent-preset-registry/src/display.ts:17`
```ts
const BUILT_IN_PRESET_KEYS: Readonly<Partial<Record<string, PresetLocaleKeys>>> = {
  standard: ..., ptc: ..., minimal: ..., cordis: ...,
```
- 兜的是：哪些 preset 算"内置"、显示哪套文案，由这张 4 项硬编码 id 表决定；`preset.name ?? preset.id` 保证每行都有东西可显示。
- 掩盖：`packages/bundle/web-app/presets` 实际有 9 档。`reviewer`/`commander`/`actor`/`subagent-slim` 在 YAML 里自报 `name: Reviewer` 等（如 `reviewer.patch.yml:12`），于是 `isBuiltInPreset` 返回 false——八种语言里永远英文；而它同时是分组判据（`packages/client/ui-agent-preset/src/client/AgentPresetSection.tsx:108`），四个官方档在 UI 上被归进"自定义"组。`name ?? id` 让"漏配文案"永远表现为正常显示。这就是"座位的两张表"：名册在 YAML，翻译键在这张表。
- 根因：preset 定义层——`PresetDefinition` 自带 copy key，由 bundle YAML 提供；`display.ts` 只做 fold，不再维护 id→key 的第二张表。

### H03 · `packages/preset/agent-preset/src/tool-face.ts:35`
```ts
export const ALWAYS_VISIBLE: readonly string[] = ['writing_lint', 'workspace_message']
```
- 兜的是：模型可见工具面 = 各 preset YAML 的 `allow` **加**这张例外表；同文件 `:44-45` 与包 README 却写"allow 列表就是完整工具面"。
- 掩盖：同一事实三处各算一遍——本表的例外、`scripts/verify-preset-faces.ts:216`（必须把 ALWAYS_VISIBLE 加回 allow 才敢算 token 预算）、`verify-wire-faces.spec.ts:335`（又拼一次 `new Set([...allowOf(derived), ...ALWAYS_VISIBLE])`）。可验证漂移：`reviewer.patch.yml:13` 的描述写 4 个工具、`:49-53` 的 allow 是 5 个；`subagent-slim.patch.yml:6` 注释写 "ten tools"、allow 列了 11 项；`commander.patch.yml:43` 又把 `workspace_message` 写进 allow，与例外表重复。没有任何门禁比对描述/注释/allow。另：`allow` 里写不存在的工具名永远不会报错（`apply` 只 deny 多出来的）。
- 根因：`tool-face.ts` 与 preset 声明之间——例外表要么并入各档 allow，要么提升为 preset 定义的一个字段，由一个消费者算出唯一可见集；`allow` 中的未知名字按"misconfiguration fails loud"报错。

### H04 · `packages/boot/app-boot/src/profile.ts:849`
```ts
} catch (error) {
  skippedBundles.push({ packageName, reason: String(error) })
}
```
- 兜的是：单个 bundle 组的任何异常都降级成"跳过该 bundle"，启动继续。
- 掩盖：try 块里包含 `loadOverlayPatches`（:847）、`bundlePatchPaths`、`assertBundlePlatform`、`evaluatePluginCompatibility`。bundle 自己的 `cordis.patch.yml` 写错语法、`dsh.bundle.patch` 结构错、兼容性不符，全部被压成一行 `skippedBundles`，该 bundle 的整组配置行静默不进入组合。兄弟函数 `loadOverlayPatches` 的 JSDoc 明写"present patch file that cannot apply must fail loud at boot, never be silently skipped"——同一真相在相邻函数里是反的。`tests/profile.spec.ts:435` 的 `'invalid patch'` 用例把跳过固化成了期望。
- 根因：`profile.ts:834-852` 按失败类别分流：平台/兼容性 → `skippedBundles`；patch 文件读取或解析失败 → throw。

### H05 · `packages/boot/app-boot/src/index.ts:1230`
```ts
const required = new Set(failures.filter(failure => (failure.entry !== undefined && failure.entry === bootstrapIncludes.get(ctx))
  || requiredStartupEntryIds.has(failure.id)))
```
- 兜的是：必需项只在"已经产生失败项"的集合里挑，`requiredStartupEntryIds` 不参与"应在场"的判定；JSDoc 自陈"Required ids absent from the tree, and disabled required entries, are ignored"。
- 掩盖：必需插件**根本不在树里**（H04 跳过的 bundle、行被删、id 写错）与被兼容性预检 `row.disabled = true`（`compatibility-preflight.ts:115`）都不会让启动失败。`inactiveEntries` 遇到 `entry.disabled` 直接 `continue`（:1116）。于是 `boot()` 正常返回一个空应用，`auditStartupEntries` 认为无事发生。
- 根因：`index.ts:1224-1239`——required 集合按"应在场"判定而非"失败项里挑"；兼容性 deny 命中的 required 行升级为启动失败。

### H06 · `packages/preset/agent-preset-registry/src/index.ts:600`
```ts
const legacy = (agent as { options?: { role?: unknown } }).options?.role
switch (legacy) {
  case 'super': return 'super'
```
- 兜的是：`PRESET_ROLES`（4 值，`definition.ts:8`）与 Agent `role` 的三值遗留词表（`super`/`agent`/`subagent`）各维护一份，取不到声明角色时回落到遗留值，再不行按 header 世系猜 `subagent-slim`，最后返回 undefined。
- 掩盖：这正是"role 门恢复"。同一"有效角色"有两张表：`definition.ts` 的 preset 词表与这里 switch 出来的遗留词表；再加一条按 `origin === 'subagent' || parentSession !== undefined || (delegationDepth ?? 0) > 0` 的推测分支。`allround.patch.yml` 这类未声明 `role` 的档，其 root Agent 解析出 undefined，权限门（消费侧 `agent?.role === 'super'`）静默为 false，无任何诊断。用 `as { options?: { role?: unknown } }` 绕开声明类型。
- 根因：`index.ts:596-617`——单一权威（durable lineage + preset 声明的 role）；遗留词表迁移完即删，未声明 role 的档在激活期报错而不是落到猜测分支。

### H07 · `packages/core/agent/src/role.ts:24`
```ts
const declared = (agent as { options?: { role?: unknown } }).options?.role
return declared === 'super' || declared === 'subagent' ? declared : 'agent'
```
- 兜的是：把声明角色收敛成三元默认值，任何取不到或写错的值都变成 `'agent'`，函数永远有返回值。
- 掩盖：`AgentOptions.role` 已声明为 `AgentRole`（`runtime-types.ts:34`），`Agent.role` 也在 `types.ts:24-25` 声明；这里既不读 `agent.role`，又用断言绕开类型。写错的 role（闭集外值、键写错）静默降级为普通 agent，权限门 `=== 'super'` 静默 false，零日志。消费侧大量直接读 `agent.role`（`packages/uitstalie/workspace-tools/src/tasks.ts:770` 的授权判断），因此"重算的角色"与"读到的角色"是两份真相。
- 根因：`role.ts:19` 只从单一权威取值并校验闭集（`assertNever`），不要读取处默认。

### H08 · `packages/api/session-controller/src/agent.ts:466`
```ts
if (typeof registry?.resolveByPath !== 'function') return undefined
const workspace = await registry.resolveByPath(cwd)
return workspace?.role === 'super' ? 'super' : undefined
```
- 兜的是：role 门在任何不确定情形下退化成"普通 agent"（注释：absent/unknown means ordinary agent）。
- 掩盖：registry 缺失、`resolveByPath` 不是函数、workspace 记录漂移（cwd 大小写/软链/记录缺失）、role 为任何未来取值，全部折叠成 undefined。属于 super 工作区的 Session 会以普通权限创建 Agent，无告警——fail-closed 但静默，权限降级不可观测。同文件 `canonical()`（:474-478）在 `fs` 缺失时返回未规范化路径，随后 `namesDirectory` 的目录冲突判定随之失真。
- 根因：`workspace` 的 `resolveByPath` 契约区分"无 workspace"与"有 workspace 但 role 不可解析"；后者应拒绝创建。`fs` 缺失应 fail loud，`cwd` 不做 `??` 默认。

### H09 · `packages/session/session-persistence-jsonl/src/format.ts:501`
```ts
if (this.issue !== undefined) {
  if (typeof decoded === 'object' && decoded !== null
    && (decoded as { type?: unknown }).type === 'turn/end') throw this.issue
  return
}
```
- 兜的是：recoverable 扫描遇到第一条坏行后吞掉其后所有行，只在遇到 `turn/end` 时才抛；没有 `turn/end` 就让 `finish()` 正常返回。
- 掩盖：损坏点之后**完整、已换行提交的合法记录**被静默丢弃（`tests/jsonl.spec.ts:2212` 固化了这一行为）。`index.ts:923` 把 `committedBytes < buffer.byteLength` 一律当 `tornTruncateTo`，首次 append 时经 `storage.ts:336` → `index.ts:1027 repair()` 真正截断文件，并播报"incomplete tail bytes were discarded"——把"已提交数据损坏"诊断成"尾巴不完整"然后物理删除。`index.ts:926` 还硬编码 `recoveredTail: []` 并注释断言"torn tail 不含完整记录"，与 scanner 实际行为矛盾。
- 根因：scanner 区分"末尾未换行残片"与"已提交坏行"并报出丢弃区间；`decodeStoredLog` 不得把中途丢弃折算成 `tornTruncateTo`（应走 `SessionPersistenceCorruptionError`）。

### H10 · `packages/session/session-persistence-jsonl/src/generation.ts:362`
```ts
if (this.issue !== undefined) {
  if (typeof row === 'object' && row !== null
    && (row as { type?: unknown }).type === 'turn/end') throw this.issue
  return
}
```
- 兜的是：历史代际迁移时吞掉坏行及其后所有行，让迁移跑到 `finish()`；同类还有 `format.ts:485-489`、v0-to-v1 `codec.ts:105-108`、v1-to-v2 `codec.ts:100-103`。
- 掩盖：迁移路径**没有** `decodeCurrentGeneration` 那道 `committedBytes !== inputBytes` 校验（`generation.ts:607-614`），被吞掉的尾部会变成"迁移成功"的产物，再由 `publishPreparedMigration` 独占发布成唯一权威的当前代际——损坏事件从此永久消失，而 `index.ts:794` 传的就是 `recovery: 'recoverable'`。
- 根因：`MigratingJsonlRows` 与 scanner 共用一次显式的 strict/recoverable 决策，`decodeStreamingMigration`（:411）复用字节完整性校验。

### H11 · `packages/api/session-controller/src/skill-catalog.ts:99`
```ts
try {
  return await presets.acquireScope(agentPreset)
} catch {
  // An unknown or unusable recorded preset falls back to the global registry.
  return undefined
```
- 兜的是：Session 记录的 preset scope 取不到时，静默回落到全局 skills registry。
- 掩盖：preset 被删/损坏/roster 未加载时，`skillRegistry` 变成 `ctx.get('skills')`，返回的是**全局**技能集而不是该 Session 组合的技能集；UI 与模型据此可看到、调用本 Session 不该暴露的 skill。无日志、无错误码，权限面被悄悄放大。这正是"未知就换源"的兜底，掩盖的是 preset 生命周期失败。
- 根因：`scopeFor` 区分"无 preset"与"preset 不可用"，后者报 `agent-preset/*` 或 `gateway/internal`。

### H12 · `packages/session/session-projection/src/index.ts:675`
```ts
try {
  state = def.stateSchema.parse(row.val)
} catch {
  continue
}
```
- 兜的是：持久化投影缓存行过不了自己的 `stateSchema` 就丢弃该 key，让列表/标题继续渲染。
- 掩盖：同一个坏行在 `restore()`（:738，无 try）会抛错并提示 "re-read from seq 0"。同一事实两套策略且无日志：某个 unit 的状态字段变了但忘了 bump `stateVersion`，该 key 会永久消失于 `cachedSnapshot`，永远没有报错暴露这个版本号缺陷；`catch` 未命名错误。
- 根因：`viewCheckpoint` 与 `restore` 共用一个"行是否可用"判定；坏行 fatal 或至少 `logger.warn` 一次（带 key/ver）。

### H13 · `packages/context/agent-instructions/src/files.ts:412`
```ts
} catch {
  signal?.throwIfAborted()
  return undefined
}
```
- 兜的是：把"读取失败"折叠成"文件不存在"，调用方 `loadBaselineInstructionSet`（:480 `if (content !== undefined)`）直接跳过，无日志、无警告、无模型可见提示。
- 掩盖：EACCES/EMFILE/EIO、读中途消失、超过 `maxSourceBytes`（:397 同样返回 undefined）与"目录里没有 AGENTS.md"完全等价。仓库自带的 `packages/AGENTS.md` 因此可以静默缺席整个会话，模型按"无工作区指令"行动；`observed`/`omitted` 都不记录它（`omitted` 只表达预算裁掉的文件）。
- 根因：`readBounded` 返回判别结果（absent / unreadable+reason），由 `agent-instructions/index.ts` 决定升格为告警；同类 `files.ts:186`、`:566`。

### H14 · `packages/context/agent-instructions/src/files.ts:312`
```ts
case 'absent':
case 'unavailable':
  continue
```
- 兜的是：`StatFileProbe` 特意区分"确认不存在"与"provider 故障"，本路径把两者合并为"跳过该候选"。
- 掩盖：三态在这个消费者里是死语义——增量路径 `state.ts:374` 会在 `unavailable` 时 `rollbackGroup()`，基线遍历却直接 continue。临时 provider 故障/权限错误让整条指令链静默消失，与"用户没写 AGENTS.md"不可区分。同类 `files.ts:347`（user-global 分支）。
- 根因：`unavailable` 要么在 `index.ts` 变成可见告警，要么删掉三态把类型降到二态。

### H15 · `packages/llm/llm/src/assembler.ts:113`
```ts
case 'tool-call': return {
  id: partial.toolCallId ?? brandString<ToolCallId>(`call-${index}`),
  name: partial.toolCallName ?? '',
  arguments: partial.toolCallArguments,
```
- 兜的是：没有 `block-start` 的裸 delta 流也能拼出"完整" tool-call——伪造 id、空工具名、原样透传可能为空的 arguments。
- 掩盖：这是 H16 两条兜底的真正源头。`name: ''` 会进入工具执行器查找；`call-3` 这类伪造 id 与会话日志 id 空间冲突；`arguments: ''` 是不可解析 JSON，被下游两个包用 `{}` 掩掉。JSDoc 明说 "tolerant of delta-only protocols"，等于把适配器不守协议变成常态。
- 根因：`assembler.ts` 自身——`block-end` 缺失或 name 为空时抛错；容错只保留 `interruptedBlocks()`（:169-179）那条显式"丢弃不可执行块"的路径。

### H16 · `packages/llm/llm-pi-ai/src/replay.ts:47`（同类 `llm-deepseek/src/serialize.ts:17`）
```ts
try { parsed = JSON.parse(raw)
} catch (_malformedArguments) { /* ...replays as {} below */ }
```
- 兜的是：模型产出的工具参数不是合法 JSON 对象时静默替换成 `{}` 后继续（重）发给 provider。
- 掩盖：重放给模型的历史 tool-call 参数被伪造成 `{}`，而该 call 的真实 tool 结果仍按原参数留在历史里——调用与结果不再互相解释，每次请求复现、无诊断。数组/标量同样压成 `{}`。DeepSeek 侧 `readReplay` 至少回调 `onReplayDegrade`，`serialize.ts` 零诊断，把"数据本身已不合法"写成"Messages 无法表示"。
- 根因：`assembler.ts`（不许产出非法 arguments）+ 入库前校验；`replay.ts`/`serialize.ts` 只应拒绝，不应造数。

### H17 · `packages/llm/llm-pi-ai/src/adapter.ts:425`（常量 `:74-78`）
```ts
const needsPlaceholder = model.api === 'anthropic-messages' && updates.toolUpdate === 'in-history'
const request = needsPlaceholder
  ? { ...options, tools: [ANTHROPIC_TOOL_UPDATE_PLACEHOLDER, ...tools] }
```
- 兜的是：给 Anthropic 请求塞一个假的 deferred-tool 占位工具，只为让"全量 deferred 工具"的请求不被上游拒绝。
- 掩盖：三处可验证后果——(a) 这是模型可见输入却在 adapter 内拼装，会话日志没有对应事件，违反 "Model-visible ⟺ logged"，重放/快照无法重建真实请求；(b) 模型真调用它（描述只写 "never call this tool"）时没有同名工具，变成未知工具失败；(c) 插在 `tools` 头部，改变 `prefix-binding` 摘要覆盖的请求前缀，也改变 KV cache 命中。真正的上游缺陷是 pi-ai 在无可激活声明时折叠 tool updates。
- 根因：`llm-pi-ai/src/context.ts`/`models.ts` 的 tool-update 投影应有可激活声明；如需注入，补一条会话事件登记为模型可见输入。

### H18 · `packages/llm/token-meter/src/index.ts:181`
```ts
baseline = usage !== null && usageTokens(usage) >= estimatedAnchorTokens
  ? { kind: 'usage', tokens: usageTokens(usage), usage }
  : { kind: 'estimated', tokens: estimatedAnchorTokens }
```
- 兜的是：provider 报了真实用量但数值小于本地 4 字符/token 启发式时，改用启发式——哪个数大用哪个。
- 掩盖：**已经到手的精确测量被丢弃**。缓存命中高的请求 `input_tokens` 不含缓存前缀，`usageTokens` 常低于估算，于是显示估算值，`baseline.kind` 在两次相同请求间可能翻转；上下文占用（决定压缩时机）因此不是测量结果。注释理由是"增量保持保守"，与"有真值就用真值"冲突。
- 根因：baseline 决议——provider 有值即真值，启发式只在 `usage === null` 时使用；增量取 `Math.max(0, …)`（:200 已有）。

### H19 · `packages/api/session-controller/src/list.ts:291`
```ts
} catch (error) {
  this.ctx.logger.warn(`api-session.list: projection column for "${header.id}" failed; serving the row without it: ${String(error)}`)
  return undefined
```
- 兜的是：投影列算错时把该行降级成"没有投影"，让列表继续渲染。
- 掩盖：`summaryKeys()`/`snapshot()`/`cachedSnapshot()` 的任何异常都会让该行丢掉 title、`sessionListMetadata.blank` 等列，而客户端无法区分"该 key 能力不存在"与"计算崩了"（`projections === undefined` 两种语义相同）。列表看起来正常，错的只是内容。
- 根因：行级失败应作为行状态上报（或让整个 list 失败），不要丢列。

### H20 · `packages/api/session-controller/src/client/index.ts:137`
```ts
const control = createSessionControlStream(remotes, {
  accept: (frame) => { sessions.handleControlFrame(frame) },
  failed: (error) => { console.error('[session-controller] control stream failed:', error) },
```
- 兜的是：全 Host 控制流的终态失败只写一行 console，界面维持现状。
- 掩盖：`RemoteSnapshotStream.consume` 捕获协议违规/业务错误后流已终止且不会自愈（只有连接 generation 变化才 `handleConnected()` 重建），期间 `ProjectionValueStore` 保留旧值继续对外服务，客户端永远停留在这份"看起来没问题"的陈旧投影上，无错误状态、无重试。同类：`gateway/src/stream-server.ts:110-114`、`remote-events.ts:260-262` 同样只 `console.error`。
- 根因：`failed` 回调应写入 `ClientSessions` 错误状态并触发 `control.restart()`；`RemoteSnapshotStream.failed` 契约缺"失败后可观察"的定义。

### H21 · `packages/api/session-controller/src/history/controller.ts:83`
```ts
if (stored?.formatStatus === 'migration-required') {
  const cached = this.ctx.get('sessionProjectionCache')?.cachedSnapshot(stored.header)
  return { kind: 'migration-required', values: { ...cached?.values } as SessionProjectionValues }
```
- 兜的是：投影缓存服务缺失或没有快照时，`{ ...undefined }` 产出一个空对象充当 `values`。
- 掩盖：客户端收到一个"合法但没有内容"的 `migration-required` 块，`applyCached({})` 什么都不填，界面显示默认值；真实原因（缓存服务不可用）被空对象吃掉，`as SessionProjectionValues` 让类型不再追问。
- 根因：`cached` 为 undefined 时报错或返回 absent；`session-projection-cache` 的 `cachedSnapshot` 返回值契约需表达"不可用"。

### H22 · `packages/api/settings-controller/src/index.ts:102`
```ts
return { writable: settings.writable, hasDocument: true, namespaces: ... }
```
- 兜的是：wire 契约里的 `hasDocument`（`packages/settings/settings/src/types.ts:60`）恒填 `true`，让设置页永远显示"打开配置文件"。
- 掩盖：Host 侧根本没有"无 document"的路径，客户端 `settings-document-store.ts:96` 的 `hasDocument ? 'ready' : 'unavailable'` 成为不可达分支，README:144 声称的"仅当 Host 确认可准备文档时才渲染该操作"是装饰性的。不可写/无文档部署上按钮照常出现，点下去变成 `gateway/internal`（`index.ts:175`）——一个 describe 阶段该回答的能力问题被推迟成点击后的内部错误。
- 根因：`settings` 的 `SettingsForms` 由 provider 报告文档能力，controller 只投影。

### H23 · `packages/api/job-controller/src/index.ts:115`
```ts
} catch (error) {
  throw new RemoteError('job/not-found', String(error), { sessionId: request.sessionId, jobId: request.jobId })
```
- 兜的是：把 `jobs.get()` 的**任何**失败都翻译成用户友好的"job 不存在"。
- 掩盖：异常类型未判别。两种预期（unknown job / 属于别的 session）之外，registry 内部任何真实缺陷（索引损坏、owner 解析抛错）都以 `job/not-found` 出现在界面，日志里连原始类别都不留；`String(error)` 还把 message 变成 `Error: ...`。杀不掉的任务会表现为"任务不见了"。
- 根因：`packages/jobs` 的 registry 把两种业务失败做成可判别 typed 错误（参照 `terminal-controller` 对 `AgentTerminalError` 的做法），controller 只映射这一类。

### H24 · `packages/api/workspace-files/src/client/change-feed.ts:177`
```ts
} catch (_streamEnded) {
  // A terminal stream failure or the Host's end: followers end quietly
  // below, and the metadata they hold stays the last known.
```
- 兜的是：变更流的终止性失败被吞掉，让 `provider.ts:85` 的 `for await` 正常结束。
- 掩盖：`provider.ts:19-21` 承诺 "A failed stat does not end the stream: the next write stats again"，但流一死就再没有下一次写入通知，文件预览永久停留在最后一次 stat 上：不报错、不重连（`$stream` 的 `ended` 分类只覆盖"代际结束"）、也不再 stat。宿主 watch 挂了，界面表现为"文件从没变过"。
- 根因：`pump` 把终止失败沿 follower 传给资源消费者（`Follower.fail(...)`），由 provider 发出 `ok:false` 帧，而不是让迭代器静默结束。

### H25 · `packages/core/tool-registry-ptc/src/ts-types.ts:241`
```ts
export function jsonSchemaToTs(schema: unknown, indent = 0): string {
  try { assertSupportedJsonSchema(schema); return flattenTypeDocument(renderSupportedSchema(schema, indent))
  } catch { return 'unknown' }
```
- 兜的是：把"渲染不了/校验不过"统一变成合法 TS 类型 `unknown`，保证 `tools:sdk` 提示段永远能拼出来。
- 掩盖：进入 `renderToolsSdk` 的 schema 在注册期已 `assertSupportedJsonSchema`（`entries.ts:48`、`schema.ts:441/:457`），这个 catch 实际只接住渲染器自身不变量抛出的错（同文件 `:131/:150/:163`）——内部缺陷被降级成模型可见的 `(args: unknown) => Promise<unknown>`，不抛、不记日志，模型对工具参数/返回类型的约束静默消失。同类 `:230` 的 `rootDocument ?? typeDocument('unknown')`。
- 根因：已 assert 的 schema 不再兜；需要降级就由唯一生产调用点 `ptc.ts:129-132` 显式降级并 `logger.warn`。

### H26 · `packages/core/tool-registry-ptc/src/ptc.ts:104`
```ts
// uitstalie-deepseek-flash, 2026/11/06, DH-902, home-write disabled: the reported run mode can never be the disabled one
const RUN_CODE_OBSERVED_MODES: readonly SandboxExecutionPolicy['mode'][] = ['read-only', 'workspace-write', 'danger-full-access']
```
- 兜的是：手抄一份"当前可观测的沙箱模式"，让输出 schema 的 enum（:304）不含被禁用的 `home-write`。
- 掩盖：权威开关是 `packages/sandbox/sandbox/src/modes.ts:28` 的 `HOME_WRITE_ENABLED`，本文件从不读取。开关恢复后，`home-write` 模式下每次 `run_code` 的 `result.sandbox.mode` 都会在 `pipeline.ts:630` 的输出校验失败（`INVALID_TOOL_OUTPUT`），一次成功运行被改写成报错。反证就在相邻 4 行：`:109` 的 `sandbox_permissions` enum 用的是权威常量 `[...ESCALATION_TARGETS]`，一真一抄。
- 根因：`dsh-sandbox` 导出"可实施/可观测模式集合"的下游投影，`ptc.ts` 用它生成 enum。

### H27 · `packages/core/tool-registry-ptc/src/ptc.ts:482`（另 `:646`、`ts-types.ts:317-318`）
```ts
// FIXME: Let image-producing tools declare their program result adaptation.
const usesProgramImage = name === 'read_image' || name === 'cua'
```
- 兜的是：用工具名硬编码"哪些工具在程序里返回 Image"，让 binding 的返回值适配看起来对。
- 掩盖：同一事实三处维护——`ptc.ts:483`（是否套 Image）、`ptc.ts:646`（`read_image` 必须恰好一张图）、`ts-types.ts:317-318`（SDK 里声明 `read_image: Image`、`cua: Image | …`），测试再各抄一遍（`tests/ts-types.spec.ts:156`、`tests/ptc.spec.ts:2086`）。新增第三个图像工具而某侧漏改，运行期值与系统提示里声明的类型直接分叉：声明成 Image 却拿到 JSON（`image.path` 静默 undefined），或反之。
- 根因：`packages/core/tools/src/contracts.ts` 的 `ToolDefinition` 增加"程序结果适配"声明，binding 与 `renderToolsSdk` 同源读取。

---

## 中置信（45 条）

### M01 · `packages/boot/app-boot/src/compatibility-preflight.ts:96`
```ts
// A damaged permission file authorizes nothing, but it must not stop the profile from starting.
const { exemptions, warnings } = readProfileCompatibility(profile.dir)
```
- 兜的是：兼容性权限文件损坏时只往 stderr 打 warnings，然后用空 exemptions 继续启动。
- 掩盖：一个写坏的权限文件与"确实一条豁免都没有"在运行期不可区分；用户看到的是"某个插件莫名被禁用"或"必需插件消失"（叠加 H05 后启动照过），而不是配置损坏。有明确"damaged"信号却只降级为提示。
- 根因：`readProfileCompatibility` 区分"文件缺失"与"文件损坏"，后者按 `Misconfiguration fails loud` 在启动期失败。

### M02 · `packages/boot/hmr/src/index.ts:914`
```ts
private async contained<T>(step: string, operation: () => T | Promise<T>, fallback: T): Promise<T> {
  try { return await operation() } catch (error) { ...warn...; return fallback }
```
- 兜的是：`reconcileProfile` 中任何一步失败都返回兜底值继续（5 个调用点：952/961/969/986/990）。
- 掩盖：961 的 `planReplacement` + `stopPlanned` 是**先** `registry.delete(plugin)` 与 `fiber.await()` 再返回（886-893）。`stopPlanned` 中途抛出时，兜底值只是"预计算的 pending 列表"，函数继续走到 `recomposeProfile`，`restartReason`（:982）取 `result.restartReason`——这次失败不会升级成 restart-required。结果：插件已被注销、模块已被 evict，调用方与 UI 却认为本次重载正常完成。
- 根因：`contained` 拆成"可回退的只读步骤"（compare/record）与"不可回退的副作用步骤"（plan/stop/evict）；后者失败必须作为重载失败上报并标记 restart-required。

### M03 · `packages/boot/hmr/src/index.ts:713`
```ts
} catch (err) {
  this.ctx.logger.warn('failed to dispose plugin at %C', path)
  this.ctx.logger.warn(err)
}
```
- 兜的是：旧插件 dispose 失败后仍注册新版本。
- 掩盖：`fiber.await()` 抛错意味着某些 disposer 未执行（注册项仍在 registry/事件总线/HMR 索引里），而 769 行已 `registry.delete(plugin)`、随后无条件 `reload(replacement, ...)`——旧插件残留注册与新插件同时生效（重复监听、双份工具、双份 effect）。
- 根因：`index.ts:704-726`——dispose 失败即中止替换并回滚。

### M04 · `packages/boot/hmr/src/index.ts:742`
```ts
} catch (err) {
  this.ctx.logger.warn(err)
}
```
- 兜的是：回滚失败被吞掉，只抛原始错误（:747 `throw error`）。
- 掩盖：730-741 的恢复循环可能也失败——旧插件既没恢复，registry 又已删除。调用方（plugin-manager `change()`，1435-1441）据结果记成 `application: 'failed'` 并恢复磁盘文件，于是磁盘与运行时状态互相矛盾，且没有任何返回值表达"运行时已被破坏"。
- 根因：回滚失败与原始错误一并上报（AggregateError 或显式 `rollback-failed` 标记）。

### M05 · `packages/boot/app-boot/src/profile-resolution/resolver.ts:186`
```ts
function canonicalPath(path: string): string {
  try { return realpathSync(path) }
  catch { return resolve(path) }
```
- 兜的是：realpath 失败一律当作"目录还没被创建"，退回配置里的字面路径。
- 掩盖：裸 catch（无 code 判断）把 EACCES/EPERM/EIO 与 ENOENT 合并。后果落在两处关键比较：`replace()` 的 `current.realDir === canonicalPath(next.packageDir)`（:485）与 `sameResolution`（:392-395）——权限故障下真实目录与配置拼写不同，比较结果变成假 `ResolutionRestartRequired` 或让已变的映射通过校验。同文件 `realSpellings`（:175-184）同样把任意错误吞成 `[]`，让 `MovedDirectories` 记/忘错误的键。
- 根因：只对 `ENOENT` 兜底，其余上抛（与 `profile.ts:339-342`、`compatibility-preflight.ts:47-51` 已有的显式 code 判断一致）。

### M06 · `packages/boot/hmr/src/package-manifest.ts:282`
```ts
try { bytes = readFileSync(path) } catch (_error) {
  // Node reports a missing manifest as absent configuration.
  return undefined
```
- 兜的是：`package.json` 读不出来就告诉 Node"没有 manifest"。
- 掩盖：注释只对 ENOENT 成立。EACCES/EIO/EISDIR 被同样处理，而 `hookBindingReadPackageJSON`（:225-232）/`getPackageScopeConfig`（:234-239）会把 `undefined` 当真值：该包被当作无 `type`/无 `exports` 的目录解析，模块格式与入口静默改变。热重载期目录正被 pnpm 替换时尤其容易命中。
- 根因：ENOENT → undefined；其余错误上抛。

### M07 · `packages/boot/app-boot/src/index.ts:115`
```ts
const replayName = basename(absolute).replace(/cordis\.ya?ml$/, 'cordis.snapshot.yml')
return resolve(dir, replayName)
```
- 兜的是：replay 模式下配置名不匹配时 `String.replace` 原样返回同一路径。
- 掩盖：`$DSH_SNAPSHOT=replay` 搭配 `--config foo.yml` 会静默用**实盘配置**跑所谓回放，快照测试可能在验证真实配置而非录制内容，且无告警。JSDoc 把"叫 cordis.yml"当前提，但没强制。
- 根因：replay 模式下 basename 不匹配 `cordis.ya?ml` 即 throw。

### M08 · `packages/boot/app-boot/src/profile.ts:901`
```ts
export function composeEntries(
  layers: readonly PatchOptions[][], warn: (message: string) => void = () => {},
```
- 兜的是：patch 告警的默认汇是空函数。
- 掩盖：忘记传 `warn` 的调用方把 "patch: entry %C not found" 整类诊断丢掉，而 `missingPatchTargets`（:147-157）存在的理由正是这个诊断不够用。`app-boot/src/index.ts:490` 的 `() => {}` 是同类第二处。另：`%C` 的 printf 替换被独立重写在 4 处（此处 :905、`index.ts:694`、`compatibility-preflight.ts:25`），include 插件改格式串时四处会静默输出错误告警文本。
- 根因：`warn` 改必填（或返回 warnings 数组）；`%C` 渲染收拢为 include 包内单一导出。

### M09 · `packages/boot/plugin-manager/src/operations.ts:378`
```ts
} catch (error) { void error; continue }
```
- 兜的是：安装前兼容性预检的失败被 `void error` 抹平。
- 掩盖：`namedSpecManifest`（:182-203）在 `pnpm view` 非零退出时返回 undefined（:200）——网络/registry 故障与"读不到 manifest"不可区分；`JSON.parse(viewed.stdout)` 失败同样落到这里。registry 不可用时**兼容性闸门整体消失**，不兼容版本被真实安装，只在事后检查（:1132）才发现并回滚文件。同文件 280-284 同理。
- 根因：把"查不到"（continue）与"查询失败"（记 warnings 且预检显式报告未校验）分开。

### M10 · `packages/boot/plugin-manager/src/index.ts:1399`
```ts
// Startup-only profiles recompose at restart; the saved patches still have to compose.
composeEntries([readProfilePatches('dsh', this.profile)])
return { warnings: [] }
```
- 兜的是：无 HMR 时用一次"只为不抛错"的组合校验充当成功，并硬编码 `warnings: []`。
- 掩盖：叠加 M08 的静默默认汇，patch 行指向不存在的条目、覆盖被上层遮蔽时，`change()` 把结果记成已保存/已应用且零告警——磁盘与生效配置的差异被这条空告警列表盖住（`missingPatchTargets` 在这里完全没被调用）。
- 根因：把 `composeEntries` 的 warnings 与 `missingPatchTargets` 结果返回给调用方。

### M11 · `packages/preset/agent-preset-registry/src/index.ts:342`
```ts
const retryable = record.failure !== undefined
...
record.failure = undefined
```
- 兜的是：派生 preset 首次读取时激活失败（base 尚未注册）会记 `failure`，并在**下一次读取**再试一次。
- 掩盖：`register()` 对 `extends` 档把 `ready` 直接设为 `Promise.resolve()`（:240），激活延迟到首次读取，于是"兄弟预设并发声明、base 可能还没注册"这个顺序问题被一条一次性重试盖住。真正的缺陷是注册期没有解析基类依赖；`ensure()`（:336-353）因此要维护 `activating`/`failure`/`broken` 三态。
- 根因：注册期按依赖顺序激活（或显式 await base），读取路径不再隐式重试。

### M12 · `packages/preset/agent-preset-registry/src/index.ts:395`
```ts
if (audit.pending.length > 0) {
  await this.owner.loader.await()
  audit = await auditRows(tree)
}
```
- 兜的是：审计发现"等待服务"的行就等 Host Loader 树稳定后重审一次——轮询到不再 pending。
- 掩盖：说明预设行的激活与 Host 服务提供存在竞态；`diagnostic()` 因此必须有"不可在 Host 行自身激活中调用"的注释约定（:381-386），把调用时序约束泄漏给所有调用者。若 Host 树永远不 settle，`list()`/`resolve()` 全部挂起。
- 根因：行激活应订阅服务就绪，而不是读时等待 + 重审。

### M13 · `packages/preset/agent-preset-registry/src/mount.ts:8`
```ts
const subtree = owner?.subtree
const subgroup = owner?.subgroup
super(ctx)
if (owner !== undefined) {
  if (subtree === undefined) delete owner.subtree
```
- 兜的是：`PresetTree` 先用局部变量保存父 entry 的 `subtree`/`subgroup`，`super()` 之后再写回，撤销基类构造函数对父 entry 槽位的覆盖；随后 `override commit(_change) {}` 把提交事件整个吞掉。
- 掩盖：`EntryTree` 基类构造函数会占用父 entry 的 subtree/subgroup（这是所有权缺陷），子类只能"保存-还原"来抵消；任何基类变更都会让这段补丁失效且无测试能证明。空 `commit` 意味着这个树的一切持久化/变更通知被静默丢弃，而它对外仍是 `EntryTree`。
- 根因：`vendor` 的 `EntryTree` 构造函数不应写父 entry 槽位（或提供显式的"游离树"模式）；内存树应显式声明不持久化，而不是覆盖空实现。

### M14 · `packages/preset/agent-preset-registry/src/composition-inventory.ts:199`
```ts
enabled: !entry.disabled,                                  // mountedCompositionRows
} catch { return 'conditional' }                            // disabledContribution
```
- 兜的是：同一"这一行启用了没"的事实两套读法：已挂载走 Loader 的 `entry.disabled`（每次 eval 表达式），未挂载走本地重算并 try/catch 成 `'conditional'`。
- 掩盖：`entry.disabled` 会 `eval(expr)` 且无保护，一个有问题的 `!!js` 表达式让 `compositionInventory()` 整体 reject、面板空白；声明侧同一行却老老实实显示 `'conditional'`。两张表连"能不能回答"都不一致。`entryId` 也不一致：声明侧裸 `row.id`（:161），挂载侧 `entry.id.slice(prefix.length)`（:197）。
- 根因：enablement 收敛成一个共享函数（含 try→conditional），挂载侧复用；`entryId` 只留一种拼法。

### M15 · `packages/core/system-prompt/src/index.ts:837`
```ts
if (completeSection !== undefined) {
  // A registered complete prompt cannot be altered or supplemented by middleware.
  presentation.sections = [completeSection]
}
```
- 兜的是：waterfall 先按文档"文本权威"跑一遍，然后若存在 complete section，就用**瀑布前**的副本把它整个换回来，丢弃 middleware 的所有修改。
- 掩盖：`system-prompt/assemble` 的契约是"waterfall 的文本权威"（:715-717），这里却让 middleware 白跑一遍再静默作废其输出。真正的决策（complete 段生效时是否允许 middleware）没有表达，靠事后覆盖"让结果看起来对"；middleware 也无法从 API 得知自己的输出被丢弃。
- 根因：`assemble()` 在存在有效 complete section 时不应进入 waterfall（或把"complete 生效"传给 waterfall 由它决定），而不是事后替换。

### M16 · `packages/core/system-prompt/src/index.ts:773`
```ts
text: retiredDefinition.retirement ?? `The earlier instructions from ${name} no longer apply.`,
```
- 兜的是：被撤销的 section 若没提供 retirement 文案，就在代码里合成一段英文提示。
- 掩盖：模型可见的提示文本来自硬编码字符串（不可本地化、不可被 prompt 所有者审计），而"某 section 没有 retirement 文案"这一配置缺口永远不暴露。同时 `interpolate: false` 让这段文本绕过模板校验。
- 根因：`PromptSection.retirement` 在注册期对会被撤销的 section 设为必填；缺失在注册时失败。

### M17 · `packages/core/system-prompt/src/index.ts:867`
```ts
// System changes that another writer logs between attempts wait for the next assembly.
if (retry && !state.needsRebuild) return []
```
- 兜的是：请求重试时跳过系统提示的写入，除非投影标记了 `needsRebuild`。
- 掩盖：`agent.ts:459` 用 `systemUpdates(!firstAttempt)` 驱动；重试期间若有别的写者落了 `system/message`，这次 assembly 的更正要被整体推迟到下一轮——本次请求带着一份**部分更新**的系统提示发出，而调用方无法区分"已同步"与"被推迟"。`retry` 是位置参数而非具名状态，调用者漏传即静默改变语义。
- 根因：把"本次 assembly 是否已提交"做成显式状态对象，而不是靠布尔位置参数 + 投影字段兜。

### M18 · `packages/core/agent-loop/src/conflict-context.ts:30`（判定在 `:164`）
```ts
const CORRECTION_WORDS = ['还是', '仍然', '又', '没改', '不对', '不是', '听不进', '我说了', '几遍', '明明'] as const
const COMPLETION_WORDS = ['已改', '改好', '已处理', '已完成', '修好', 'done', 'fixed', 'already'] as const
```
- 兜的是：用两张词表 + 字符 2-gram Jaccard(≥0.4) 判定"用户反复纠正同一条请求、助手却声称已完成"，再合成一段英文 escalation 提示塞进 runtime context。
- 掩盖：这是用文本启发式顶替结构化的"用户拒绝"信号。`COMPLETION_WORDS` 是无词边界的 `includes`，匹配 lowercased 全文："not done yet"、"undone"、"prefixed"、"not already fixed" 全部命中；`CORRECTION_WORDS` 是纯中文，英文用户永远触发不了。于是模型会收到"your last completion claim was not accepted"这类**可能是捏造的事实陈述**写入 prompt；判定过程不落任何事件，无法审计或回放。
- 根因：由用户侧/工具侧产出结构化的 rejection 事件作为唯一判据（至少加词边界），并把触发判据记进 runtime-context 来源；不要用词表猜意图。

### M19 · `packages/core/agent-loop/src/agent.ts:645`
```ts
} catch (error: unknown) {
  // Middleware may serve an unregistered route; terminal dispatch still requires an adapter.
  if (!(error instanceof LlmError) || error.code !== 'NO_ADAPTER') throw error
  config = proposedConfig
```
- 兜的是：吞掉"没有注册 adapter"的早失败，让这一步继续走到 `buildRequest`，把 `system/message`、`user/message`、`request/header` 都提交出去。
- 掩盖：`preparedCall` 是唯一的 stream 来源；继续后 `llm.stream(request)` 会再抛同一个 `NO_ADAPTER` 并归一成 terminal failure chunk——这条路**永远不可能成功**。catch 的唯一效果是把失败推迟到已提交模型可见事件之后（这些 user 消息永久留在 surface 且没有对应回答）。
- 根因：`prepareRequest` 里让 `NO_ADAPTER` 直接抛出（或在 `agent/request` 后做一次路由存在性校验）。

### M20 · `packages/core/agent-loop/src/inbox.ts:90`
```ts
return state as unknown as InboxWireState
```
- 兜的是：把 `UserMessage[]` 队列当 `JsonValue[]` 的 wire 视图直接返回（:125 处第二个 `as unknown as` 连 schema 一起断言）。
- 掩盖：`packages/core/agent/src/types.ts:55-64` 自陈 `UserMessage` 的 source union 携带 `unknown` replay 字段、无法跨 typert Remote 边界；这里两次断言宣称恰好能跨。一旦某条待处理消息的 source 带非 JSON 值，Remote 侧拿到的就是未验证对象。
- 根因：wire 层做真正的 JSON 投影（显式字段白名单或序列化往返）后在边界校验。

### M21 · `packages/core/agent-loop/src/index.ts:421`
```ts
const { provider, model, reasoningEffort } = options
if (!provider || !model) return
```
- 兜的是：配置路由缺一半时直接 return，让 Agent 用默认路由启动。
- 掩盖：`Config` schema（:343-345）对 `provider`/`model` 只用 `z.string()`（允许空串），却对 `reasoningEffort`/`sessionId` 用 `.min(1)`。`model: ""` 或只写 provider 的 cordis.yml 行能通过校验，随后整条配置路由被静默丢弃，`agent.model.select()` 从不被调用，Session 跑在默认模型上，无日志无错误。
- 根因：schema 加 `.min(1)`，并在 `validateConfiguredAgents`（:315）要求 provider/model 成对，加载期失败。

### M22 · `packages/core/agent-loop/src/runtime-context.ts:83`
```ts
const body = sections.map(section => section.text).join('\n\n')
  .replace(/<\/system-reminder\s*>/gi, tag => `<\\${tag.slice(1)}`)
```
- 兜的是：把 provider 提供的上下文正文里的 `</system-reminder>` 转义掉，让快照包裹标签不被提前闭合。
- 掩盖：只对这一个闭合标签做字符串替换，其它结构标签、嵌套开标签一律不处理——"provider 文本不得自带结构"这个收口没做。转义后的正文与同一消息 `source.sections`（:90，存未转义原文）不一致，模型看到的文本与日志/前端按 `source.sections` 重建的文本在字符级分叉，破坏 "Model-visible ⟺ logged"。
- 根因：在 `renderContextSections`/`joinContextSections` 统一负责转义或禁止 provider 输出结构标签。

### M23 · `packages/compaction/compaction-basic/src/index.ts:306`
```ts
} catch (error: unknown) {
  ...
  ctx.logger.warn(`step compaction failed: ${message}; continuing the turn`)
}
return next()
```
- 兜的是：pre-step 压力压缩抛错时吞掉异常、只打 warning，让 step 照常进入下一次请求。
- 掩盖：`summary is not smaller than the shadowed content`、`SurfaceChangedError`、commit/flush 失败全部降级成日志，会话带着**仍超阈值**的上下文继续发请求；唯一兜底是 provider 自己报 `CONTEXT_WINDOW_EXCEEDED`（另有 1 次重试上限）。若模型窗口大于 token-meter 估算（见 H18），请求会静默成功——阈值变成建议值，用户永远看不到"压缩彻底失效"。同类：:343-350 把 `surface.replaceGeneration` 前进当"可重试证据"，摘要阶段失败只留 warning 就消耗一次 overflow 重试。
- 根因：失败按可恢复/不可恢复分类（`TargetPressureConfigError` 已有先例），不可恢复升级为会话可见错误或拒绝该步。

### M24 · `packages/session/working-directory/src/index.ts:134`
```ts
const contribution = assembly.contexts.find(entry => entry.name === 'working-directory:current')
if (contribution === undefined) assembly.contexts.unshift({ name: 'working-directory:current', text, interpolate: false })
```
- 兜的是：注册过的 `required: true` prompt context 若没出现在装配结果里，就在 waterfall 末尾把它重新塞进去。
- 掩盖：`required: true` 的贡献缺失本身就是装配契约被破坏（顺序/去重/过滤规则变化），这里不报错反而补回，并用 `unshift` 把它挪到**位置 0**，与声明的 `WORKING_DIRECTORY` 顺序不一致；同一段文本在两处维护（注册时的 `text` 函数与这里的 `contextText`）。症状会是 prompt 段落顺序静默改变。
- 根因：缺失即抛错，把装配缺陷暴露在 `core/system-prompt` 侧。

### M25 · `packages/session/session-projection-cache/src/index.ts:241`
```ts
} catch {
  // Cached rows are disposable derived data. Retry from the exact log so a
  // stale schema cannot make a valid Session unreadable.
  return this.ctx.sessionProjections.hydrate(session, {}, events, SessionLogOffset(0))
}
```
- 兜的是：缓存行反序列化失败就整批丢掉、从全量日志重折一次，让会话照常打开。
- 掩盖：这是本文件唯一**不记日志**的失败路径（对比 `flushSoft`:374、`coldSnapshot`:304 都 warn）。某 unit 的 schema 一旦系统性失配，每个会话都默默走全量重折：额外启动成本、没有任何信号、也不会有人去修 `stateVersion`。"代价是更长的 tail replay"这句注释在这里不成立——它没有记录代价。
- 根因：catch 命名错误并 `logger.warn`（带 key/ver），把"丢弃缓存"变成可观测事件。

### M26 · `packages/session/session-stats/src/projection.ts:147`
```ts
llmMs: state.llmMs + Math.max(0, event.time - open.startTime),
```
- 兜的是：把负的时长钳到 0，让累计耗时永远是合理非负数。
- 掩盖：`event.time` 非单调（时钟回拨、恢复的日志来自不同时钟、测试注入）时，模型耗时/首字延迟/decode 时间全部少算且无痕迹，`llmMs` 与 `steps` 的比值静默偏低，拿它对账性能会指向错误结论。同类：:151/:155/:174（`toolMs` 同样被钳）。
- 根因：累计前检测 `event.time < open.startTime` 并记"时钟不连续"计数或丢弃该步；`session/event` 的 time 由 `core/session` 保证单调。

### M27 · `packages/context/time-context/src/index.ts:70`（另 `:195`）
```ts
Duration.fromMilliseconds(Math.max(0, elapsedMs))
...
if (lastInjection != null && now >= lastInjection && now - lastInjection < refreshIntervalMs) return decision
```
- 兜的是：时钟倒退时 `elapsed` 钳成 0 并渲染 "Elapsed since ...: 0s"；节流条件用 `now >= lastInjection` 让倒退被当作"不节流"。
- 掩盖：一次时钟回拨让模型收到"0 秒过去了"这个**假事实**，同时击穿 `refreshIntervalMs` 的持久化节流（每次请求都落一条 durable `user/message`，增加上下文压力与日志体积）。倒退既没被记录也没被区分于"真的很快"。
- 根因：倒退渲染为显式 "clock moved backwards"，并在节流判定里按"已注入"处理（`now < lastInjection` 也跳过）。

### M28 · `packages/session/session-checkpoint-policy/src/index.ts:67`
```ts
const session = ctx.sessions.get(options.sessionId)
return session === undefined ? next() : afterCheckpoint(ctx, session, next)
```
- 兜的是：`sessionId` 存在但会话取不到时，直接放行到适配器。
- 掩盖：同文件写明 "Checkpoint failures are fail-closed at the model and tool side-effect boundaries"，工具路径（:73）在 abort 时返回规范错误结果；模型路径却在会话缺失时既不 flush 也不报错，请求在没有持久化屏障、没有诊断的情况下发出——会话存储与会话服务不一致被彻底掩盖。
- 根因：`llm/stream` 监听器与 `tools/execute` 保持对称的 fail-closed + 可见报告。

### M29 · `packages/session/session-format-v2-to-v3/src/codec.ts:53`
```ts
finish(context) {
  if (issue === undefined) return decoder.finish(context)
```
- 兜的是：只要出现过坏行，就跳过底层 v2 解码器自己的 `finish()` 校验，改用本层记录的 `acceptedInheritedCut ?? 0`（:60）补出继承切点。
- 掩盖：继承切点被同一份代码维护两处（v2 decoder 与 v3 wrapper）。两层不一致时（例如末尾 `session/end-seed` 被吞），wrapper 用自己的账目"对上"，v2 侧的不变量永远不生效；未 seeded 时静默返回 0。
- 根因：底层 decoder 独占切点不变量，wrapper 不得在异常路径重算。

### M30 · `packages/session/session-format-v3-to-v4/src/sources.ts:64`
```ts
if (RELEASED_SAME_NAME_PRODUCERS.has(plugin)) return plugin
return `plugin:${plugin}`
```
- 兜的是：表里没有的 v3 plugin 身份，被静默映射成合成的 `plugin:<name>` kind。
- 掩盖：`RENAMED_PRODUCERS`/`RELEASED_SAME_NAME_PRODUCERS` 是"插件→当前 producer kind"的第二份真相（第一份在生产者自身）。未收录的插件（改名/删除/第三方）不报"未知身份"，而是写成任何在装插件都不会发出的 kind；`message-sources.ts:9` 只拒绝 `kind === 'plugin'`，伪造值通过校验并永久留在迁移后的日志里，用户可见的消息来源归属变成无主值。
- 根因：从已安装的 source-kind 词汇/生产者注册表派生；未知身份抛 `SessionFormatUnsupportedMigrationError`。

### M31 · `packages/session/session-format-v0-to-v1/src/migration.ts:342`
```ts
code: typeof reason['code'] === 'string' ? reason['code'] : 'UNKNOWN',
```
- 兜的是：released v0 的 `turn/end` 错误没有 `code` 时补一个看起来合法的 `'UNKNOWN'`。
- 掩盖：迁移后的日志声称发生了带 `UNKNOWN` 代码的错误，而源日志根本没有代码字段；消费方（telemetry/stats/错误分类）会把"字段缺失"读成"确实编码为 UNKNOWN 的错误"。`tests/legacy.spec.ts:135` 把捏造断言成期望输出。
- 根因：省略该字段或写入可区分的"源无代码"标记，不要复用当前枚举里的值。

### M32 · `packages/api/session-controller/src/commands.ts:399`
```ts
} catch (error) {
  if (this.hasPromptRequest(agent.session, request.requestId)) return { accepted: true }
  if (remoteErrorOf(error) !== undefined) throw error
  ...
  throw new RemoteError('session/agent-busy', `prompt rejected: ${reason}`, { reason })
```
- 兜的是：任何非 Remote 异常（编排内部 bug、`agent.steer` 抛出、附件管线断言）都被改写成 `session/agent-busy`。
- 掩盖：`agent-busy` 在客户端语义是"稍后重试"，于是内部缺陷被当作可重试的瞬时忙，用户重试、日志只剩 `pending prompt rejected: ...`，从不出现在 `gateway/internal` 的故障面上。
- 根因：只把已知的忙/冲突条件映射成 `session/agent-busy`，其余原样抛出。

### M33 · `packages/api/gateway/src/client/remote-events.ts:193`
```ts
let resolved: Context | TypertOwnedValue<Context> | undefined
try {
  resolved = adapter?.resolve(frame.agentId)
} catch (error) {
  this.reportError(frame.event, error)
}
```
- 兜的是：Agent Context 解析抛错后按"没有监听者"继续，`outcome` 保持 `{ kind: 'next' }` 回传 Host。
- 掩盖：本应回答该 waterfall（approval/question）的 Client 因解析失败被当成"无人处理"，Host 侧 waterfall 走默认分支——权限/确认类事件被判为未处理而不是失败；只有浏览器 console 有一行。
- 根因：把解析失败作为 `{ kind: 'rejected' }` 回报；上游在 `contexts.getClient('agent').resolve` 契约。

### M34 · `packages/api/gateway/src/index.ts:639`
```ts
} catch {
  source.resolve({ kind: 'next' })
  return
```
- 兜的是：`context.value.effect(...)` 注册失败时，把被转发的 Agent 事件当作"无人处理"直接 resolve。
- 掩盖：Agent Context 已释放/注册被拒时，一个已转发给 Client 的 approval/question waterfall 静默按 next 继续，事件被吞掉；响应方永远等不到，Host 也拿不到拒绝原因。相邻的 `catch (error) { source.reject(error) }` 才是正确形状。
- 根因：`startRemoteEvent`（:628-642）统一 `source.reject(error)`。

### M35 · `packages/api/session-controller/src/state/controller.ts:147`
```ts
if (!retried && observation.source === 'live') return undefined
...
return state ?? this.readState(sessionId, signal, true)
```
- 兜的是："重试一次"——第一次读到 live 源就丢弃，重读时不再检查 `source`。
- 掩盖：重读恰好仍拿到 `source === 'live'`（attach 与读取竞争两次）时，返回 `{ active: false, running: false, queue: null }`，即对一个正在运行的 Session 断言"未激活/未运行"。`wait()` 据此以 `reason: 'idle'` 结束等待，调用方误以为任务完成。
- 根因：把"读期间 attach"作为可重试信号循环到稳定，或在 `source === 'live'` 且 `agents.get` 缺失时继续重试而非降级采样。

### M36 · `packages/api/session-controller/src/commands.ts:489`
```ts
if ('error' in found) {
  if (found.error.code !== 'session/not-found') throw found.error
  throw new RemoteError('session/queue-item-not-found', 'queued item is no longer pending', { itemId: request.itemId })
```
- 兜的是：Session 根本不存在/激活失败被发现是 `not-found` 时，改写成"队列项已不在"。
- 掩盖：客户端据此把乐观行当作"已被消费/移除"直接退休，而不是显示 Session 不存在；一个损坏或未激活的 Session 在 UI 上表现为"队列项消失"，掩盖 attach/resume 失败。
- 根因：直接透传 `session/not-found`；"agent 解析失败"与"队列表项缺失"应在 `resolveAgent` 的返回契约里区分。

### M37 · `packages/api/gateway/src/client/index.ts:536`
```ts
descriptor.parameters.forEach((parameter, parameterIndex) => {
  if (parameterIndex === projection?.parameterIndex) return
  const value = values[valueIndex]
  if (value !== undefined) args[parameter.wire] = value
```
- 兜的是：显式传入的 `undefined` 参数被丢弃（为绕开"JSON 没有 undefined"）。
- 掩盖：调用方 bug（少传/传错变量得到 undefined）被静默改写为"该参数未出现"：`acceptsUndefined` 的 strict 参数静默走默认值，必填参数则让 Host 报 `missing ...`，把本地编程错误伪装成协议参数缺失。Host 侧 `assertExactArguments`（`gateway/src/index.ts:1623-1627`）对 `src-json` 无条件放宽必填校验，是同一兜底的另一半。
- 根因：`prepareInvocation` 按 `parameter.acceptsUndefined` 显式判定并抛错；必填判定不要对 `src-json` 一律放行。

### M38 · `packages/llm/llm-retry/src/index.ts:53`（消费于 `:204-212`）
```ts
try { return { type: 'decision', decision: await next() } }
catch (error: unknown) { return { type: 'error', error } }
```
- 兜的是：下游恢复策略抛错时把异常收成一个日志字段，`always` 模式仍照常退避重试。
- 掩盖：下游监听器抛错往往是"这个失败不该重试"的唯一信号（它拿到的 `LlmFailure` 比本策略更具体）。`warn(... ignored a downstream recovery failure)` 之后继续无条件重试——不可重试的缺陷（如 `MALFORMED_RESPONSE`）在 `always` 模式下被无限重放。"为什么下游拒绝了"只剩 `%o`。
- 根因：下游 error 应中止本次恢复（返回 `next()` 或抛出）；`always` 的"无限重试"只覆盖 `LlmFailure`，不覆盖"策略本身崩了"。

### M39 · `packages/llm/llm-deepseek/src/upload-index.ts:123`
```ts
try { return parseIndex(await readFile(this.path, { encoding: 'utf8', signal })) }
catch (error: unknown) {
  if (absent(error) || error instanceof InvalidUploadIndexError) {
    return { formatVersion: 3, records: [] }
```
- 兜的是：索引损坏或 `formatVersion` 不是 3 时当作空索引。
- 掩盖：(a) 真损坏（`parseIndex` 对非法记录/重复映射抛的就是 `InvalidUploadIndexError`）与"文件不存在"同待遇，无 warn；(b) 更高版本（别的构建写的）被当成损坏，`commit()`/`remove()` 随后 `save()` 覆盖全文件，证据与别人的映射一起消失，每张图重新上传、配额与远端文件被浪费。
- 根因：损坏要 warn 并以新文件名隔离原文件；`formatVersion !== 3` 显式拒绝。

### M40 · `packages/llm/llm-deepseek/src/images.ts:54`
```ts
content: message.content.map((block): ContentBlock => block.type === 'image' && missing.has(...)
  ? { type: 'text', text: `[image unavailable: attachment ... is missing from the attachment store]` }
```
- 兜的是：附件对象丢失的图片换成一句文本占位，请求照发。
- 掩盖：`ATTACHMENT_NOT_FOUND` 被降级成"模型看见一句说明"，用户与界面看不到任何诊断——同一文件里 `onReplayDegrade` 会为"重放元数据不可用"上报，而"用户上传的图片没了"只进模型上下文。JSDoc 自认成因是"恢复时日志有了、attachments 目录没有"，那正是应当可见的数据丢失。
- 根因：附件恢复路径必须让缺口暴露；`images.ts` 至少抛可上报的降级事件，而不是静默改写历史。

### M41 · `packages/llm/deepseek-llm-api-extensions/src/index.ts:138`（状态 `:85`）
```ts
} catch (error) {
  if (!request.signal.aborted && !this.warnedFields.has(field)) {
    this.warnedFields.add(field)
```
- 兜的是：贡献者 `prepare()` 失败就把该字段从本次请求删掉继续发；`warnedFields` 让它"以后失败都保持沉默"。
- 掩盖：一次 `warn` 之后，同一进程里该扩展字段**永久缺席**每一次请求，表面现象是"请求成功"。这是贡献插件缺陷（或 field 值不可 `structuredClone`）被降级成静默功能缺失，日志去重反而保证它不会再出现。同类 `llm-deepseek/src/request-extensions.ts:40-48`：合并体序列化失败回退为裸 body，把成因记成"字段被省略"。
- 根因：`prepare()` 异常按 `REQUEST_EXTENSION` 失败上报（`request-extensions.ts:31-33` 已有该路径），去重只对同一错误对象生效。

### M42 · `packages/llm/llm-pi-ai/src/prefix-binding.ts:31`
```ts
/** Seed of every digest chain; changing the digest input or its serialization requires a new seed. */
const DIGEST_SEED = 'dsh-llm-pi-ai/prefix-binding/v1'
```
- 兜的是：用运行时算的摘要去"预测" pi-ai 的序列化前缀是否与签名匹配。
- 掩盖：影子真相——"请求前缀"被维护在两处（pi-ai 的 messages 序列化，以及这里的 `chain(digest, message)`）。注释承认 pi-ai 升级若只改序列化不改对象则摘要不变，此时旧签名被当作有效重放，Anthropic 整体拒绝请求（表现只有 400，失败点离根因很远）；反向改动则全部历史 thinking 被误删，静默降级（`onOmitted` 只计数）。
- 根因：不要复制序列化语义；用 pi-ai 暴露的签名/replay 能力，或把摘要锚定在序列化后的请求字节上。

### M43 · `packages/llm/llm/src/assembler.ts:187`
```ts
get finish(): FinishReason {
  return this._finish ?? { kind: 'stop' }
}
```
- 兜的是：流没给终止 chunk 也算"正常停止"。
- 掩盖：适配器提前关闭（缺 finish chunk）与真正 `end_turn` 在消费端完全同形。DeepSeek 有 `translate.ts:179` 的 `STREAM_CLOSED` 兜着，但 `packages/core/agent-loop/src/assistant-stream.ts:132-135` 直接透传这个默认值，注释还写 "defaulting to stop when the stream omitted one"——非 DeepSeek 适配器一旦少发终止块，截断的回答被当作完整回答落库。
- 根因：把"缺终止 chunk"作为显式状态（`STREAM_CLOSED`），由 agent-loop 决定降级。

### M44 · `packages/llm/token-meter/src/measurement-projection.ts:92`（配合 `:91`）
```ts
try { return advanceMeasurement(state, event) }
catch (_error) {
  return { ...state, invalidSeq: event.seq }
}
```
- 兜的是：折叠抛错时丢掉错误、只记住一个序号，让投影单元继续存在。
- 掩盖：`invalidSeq` 一旦置上，`:91` 的 `if (state.invalidSeq !== null) return state` 让**此后所有事件都不再折叠**，measurement 静默冻结在该点；被丢掉的 `_error` 只有恰好有人对该 seq 调 `measure()` 时才重现。触发条件是 `assistant/message` 缺匹配 `step/start`（:62-66）——上游写入方的真实缺陷，这里把崩塌变成静默停更。
- 根因：修上游 step/start 保证；投影侧把失效状态发布为可见诊断。

### M45 · `packages/bundle/headless/src/startup.ts:87`
```ts
if (argument === '--session-id' || argument === '--policy'
  || argument === '--approval-policy' || argument === '--add-dir') index += 1
```
- 兜的是：为了在 commander 报错之前就知道"这次调用要不要 `--json` 契约"，用一份手写的"哪些选项吃操作数"清单重扫 argv。
- 掩盖：这是 commander 选项表的影子副本（`headlessCommand()` 的 `.option(...)` 才是权威）。新增取值选项忘加进列表时，`--new-flag --json` 里的 `--json` 被当成真 flag：装上 JSON 错误覆盖、吞掉 stderr 上的 commander 输出（:114-119），把一次用法错误变成 stdout 里的一条 JSON——恰恰是 `--json` 没被要求时最糟的结果。
- 根因：从 commander 的 option 定义派生取值选项集合，或改在 `program.error` 里用 `program.opts().json` 判定。

---

## 低置信（12 条）

### L01 · `packages/preset/persona/src/index.ts:59`（另 `:64`、`:66`）
```ts
complete: config.complete ?? false,
text: config.suffix ?? '',
if (!(config.includeRuntimeContext ?? true)) ctx.systemPrompt.suppressRuntimeContext()
```
- 兜的是：`Config` schema（:42-47）已给 `''`/`false`/`true` 三个默认，`apply` 又各用 `??` 补一遍。
- 掩盖：默认值有了两个家。schema 默认改了而这里没改，"直接调用 apply"与"经 Loader 解析"两条路径行为不同；也让读者无法判断某个 `??` 是在兜 schema 还是兜真缺失（`prefix` 是 required 却没有 `??`，同一函数三种写法）。
- 根因：schema 是唯一默认源。同类：`workspace-controller/src/index.ts:63-64` 的 `config as Required<Config>`。

### L02 · `packages/boot/config-editor/src/index.ts:99`
```ts
override: structuredClone((loaded.patches.findLast(
  row => row.id === entry.options.id && row.config !== undefined,
)?.config ?? {}) as Record<string, unknown>),
```
- 兜的是：无法表达的 override 一律显示为 `{}`。
- 掩盖：:86 特意用 `Object.hasOwn(patch, 'config')` 承认"own config key 即使值为 undefined 也覆盖继承"，这里却用 `row.config !== undefined` 过滤再 `?? {}`——显式写下的 `config:`（null/undefined）被渲染成"没有覆盖"，用户按界面保存时走向删除覆盖而不是保留意图。
- 根因：override 表达三态（无 own key / own key 为 undefined / 有值），不要用 `{}` 合一。

### L03 · `packages/boot/hmr/src/watch-config.ts:96`
```ts
const closing = watcher.close()
watcher.on('error', onError)
await closing
```
- 兜的是：关闭 watcher 后重新挂 error 监听，让 Windows 上 chokidar 稳定轮询对已删文件 `stat` 得 EPERM 的预期错误消失。
- 掩盖：（平台分支，只记不判）`onError` 在 `disposed` 后直接 return，因此除该 EPERM 外，关闭期间真正的 watcher 故障也被一起吞掉，`dispose()` 仍正常返回。
- 根因：区分 chokidar 已知的写稳定 EPERM 与其它错误，其余仍 warn。

### L04 · `packages/core/tools/src/index.ts:451`
```ts
resolve(options: { readonly agent?: ScopeKey; readonly modelSelection?: unknown; readonly signal?: AbortSignal } = {}) {
  const definitions = this.getAll(options.agent)
  return { view: () => new Map(definitions.map(d => [d.name, d])), dispose: () => {} }
```
- 兜的是：给"分支本地已 pin 住 step 定义的调用者"一个看似完整的解出/释放形状。
- 掩盖：`modelSelection` 与 `signal` 被接收后完全丢弃，`dispose` 为空函数：调用方传模型选择以为拿到该 step 的工具视图，实际拿到全量列表且无报错。仓库内调用者只剩一个测试（`packages/uitstalie/dafeiyu/tests/lifecycle.spec.ts:305`），属 `packages/AGENTS.md` 点名"只有一个内部调用者的公开服务方法"。
- 根因：删掉未消费入参，或让 `resolve` 真正按 `modelSelection` 过滤并返回可验证的 disposer。

### L05 · `packages/api/job-controller/src/observe.ts:110`
```ts
/* v8 ignore start -- a non-empty batch always has a last chunk; the arm only discharges noUncheckedIndexedAccess. */
const end = last === undefined ? next : last.at + Buffer.byteLength(last.text, 'utf8')
```
- 兜的是：一个只让类型检查过关的分支，回退值是**整次读取的** `next`。
- 掩盖：回退不走"这一帧的末尾"而走"整段读完的末尾"——一旦走到，`next` 越过尚未发出的 chunk，游标前跳、丢字节，而帧看起来完全正常。注释承认分支不可达，等于把索引访问疑问留在原地。
- 根因：显式累积 `let end = next` 并在循环里推进，让 `last` 不可能为空。

### L06 · `packages/api/session-controller/src/client/transport.ts:72`
```ts
case 'append': {
  return { type: 'append', entry: change.entry as unknown as SessionLiveEventEntry,
```
- 兜的是：journal 的 `Entry` 类型描述不了"live append"，用 `as unknown as` 越过类型。
- 掩盖：AGENTS.md 禁止新增 `as unknown`；真正的缺口是 `RemoteJournalStream` 把"页内 durable 记录"与"页外 live 条目"混用同一 `Entry` 类型参数，只能靠 `follow()`（:252）的一次 `assertSessionWireEvent` 兜住，换 journal 实现就失去校验。
- 根因：`journal-stream.ts` 的 `RemoteJournalFrame`/`RemoteJournalChange` 用两个类型参数。

### L07 · `packages/api/session-controller/src/client/sessions/session.ts:1055`
```ts
address: this.address.mode === 'unknown' && identity != null
  ? { ...this.address, mode: identity.mode }
  : this.address,
```
- 兜的是：地址里 `mode: 'unknown'`（`manager.ts:176-180` 从列表 header 合成）在快照渲染时用 `subagent` 投影就地修补。
- 掩盖：同一事实两处维护——展示层拿到投影的 mode，而 `sessionAddress()`（:1075-1079）仍把带 `'unknown'` 的地址当传输路由发给 Host；不一致时界面显示的模式与实际请求模式不同，且没有一处是权威来源。
- 根因：`manager.subagentAddress` 不应合成 `'unknown'`；`Session.buildSnapshot` 不二次修补。

### L08 · `packages/compaction/compaction-basic/src/unload.ts:269`
```ts
return { unloaded, tokensFreed, remaining: 0,
```
- 兜的是：`UnloadBatchResult.remaining` 的 JSDoc 写"批次预算用尽而剩余的候选数"，实现恒返回 0。
- 掩盖：真实剩余数只在 `selectUnloadBatch`（:213）算过一次，`applyUnloadBatch` 拿不到却伪造 0；调用方（`index.ts:227-238`）只好改用 `selectUnloadBatch` 的 remaining，于是同一事实两份，其中一份是常量谎言。`applyUnloadBatch` 是导出函数，新消费者读 `remaining` 会拿到 0 而不报错。
- 根因：接收/返回真实 remaining，或删掉该字段。

### L09 · `packages/core/agent-loop/src/index.ts:907`
```ts
} finally {
  preparation?.[Symbol.dispose]()
  await handle?.close().catch(() => {})
```
- 兜的是：resume 失败路径上关闭 write handle 的错误被空 catch 吞掉，以保证原始错误继续抛。
- 掩盖：与同文件 teardown 的契约相反——:601-605 显式收集 `stored?.handle.close()` 失败并注明 "A failed final drain is retained here rather than logged away"。这里 `handle.close()` 正是 resumed session 的最终 drain，失败意味着尾部事件可能没落盘、写占用可能没释放，却既不上报也不记录。
- 根因：沿用 :672-674 的显式写法（至少 `logger.warn`，或 AggregateError 再抛）。

### L10 · `packages/api/session-controller/src/client/sessions/manager.ts:857`（另 `service.ts:502`）
```ts
function workspaceAttachSessionId(error: RemoteFailure): SessionId | undefined {
  return error.code === 'session/workspace-attach-failed' ? error.details.sessionId : undefined
}
```
- 兜的是："Workspace 挂载失败但 Session 已创建"这一事实，靠字符串错误码 + 未校验的 `details.sessionId` 在客户端重建。
- 掩盖：同一事实两处各维护一份判断（`service.ts:502-505` 的 fork 分支与这里的 create/fork 分支），错误码改名或 details 漂移时不会编译失败；`details.sessionId` 直接当 `SessionId` 用，未经 wire 校验。
- 根因：由 `dsh-workspace` 的 attach 契约返回部分成功值（`{sessionId, attached:false}`），客户端只保留一处解析点。

### L11 · `packages/core/tool-registry-ptc/src/ptc.ts:290`
```ts
...RUN_CODE_CONTROLS,
```
- 兜的是：静态 spec 无条件暴露 `sandbox_permissions`/`justification`/`timeoutMs`，再在 `execute` 里逐条手写拒绝（:321-330）。
- 掩盖：同一张"有哪些控件"的表存在三份——`RUN_CODE_CONTROLS`（:107-111）、按运行时裁剪的 `controlParameters`（:113-124）、`execute` 的 if 拒绝（:321-330）。`defineTool` 用注册时编译一次的静态 spec（`schema.ts:580/:601-605`），"该运行时没有 timeoutMs"永远只能靠手写检查兜住；任一处漏改，模型能成功提交一个被静默忽略的参数。
- 根因：参与校验的 spec 只留一个来源（随运行时变化的那份），`execute` 对同一份能力表断言。

### L12 · `packages/session/session-telemetry-otel/src/index.ts:397`
```ts
emit(_record: SessionTelemetryRecord): void {}
```
- 兜的是：让 `SessionTelemetryBackend` 的抽象 `emit` 契约在类型上被满足，使类可实例化。
- 掩盖：接口文档要求 `emit` 是"非阻塞入队"，实现是静默丢弃；任何拿 `ctx.sessionTelemetry` 直接上报的消费者都得到"成功"的假象。原因（只有新的 canonical feedback 提交才授权捕获）只写在构造函数/类注释里，`emit` 的 JSDoc 与接口侧完全不知情。
- 根因：把"仅 feedback 授权"建模进 Service 定义（例如 `capture()`），或让 no-op 实现 warn 一次。
