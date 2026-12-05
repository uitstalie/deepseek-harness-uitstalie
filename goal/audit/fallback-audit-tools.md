# 全仓审计 · 第 2 线：工具、执行与平台层（兜底模式）

审计规则：一段代码如果明显是为了兜底某个问题而存在（让结果看起来对、让流程继续、让报错消失、让输出可读），就说明这里存在尚未被发现的问题——标记它，并指出它掩盖了什么。

- 范围：`packages/` 下工具、执行、平台层 45 个目录的 `src`（含子包）；`tests/` 只在掩盖产品缺陷时引用。
- 方法：只读；grep 定位模式 + 逐条读源码确认。未修改代码、未运行构建、未 commit。
- 结论：**共 62 条**——高置信 15 条、中置信 39 条、低置信 8 条。另有一批有明确语义的容错（网络退避重试、幂等写入、输入校验、超时取消、有可见上报通道的降级）已排除。
- 最值得先修的三类：① 输出/投影层为了让界面"看起来对"而编造事实（伪造退出码、伪造 HTTP 200、伪造"已导入"）；② 安全边界上的静默降级（沙箱授权丢失被伪装成策略拒绝并提示升权、守卫钩子入参改写被忽略）；③ 同一事实维护两份且已分叉（工具清单、marker 契约、错误码表、权限派生）。

---

## 高置信（15 条）

### H1 · `packages/fs/fs-patch/src/apply.ts:42-47`

```ts
for (const normalize of MATCH_PASSES) {
  const expected = pattern.map(normalize)
  for (let index = first; index <= last; index++) {
    if (expected.every((line, offset) => normalize(lines[index + offset] as string) === line)) return index
```

- 兜的是什么：第 4 轮匹配把弯引号/短横线/全角空格归一后再比较，使模型写的补丁总能"匹配上"，`apply_patch` 因此不会因为标点差异报不匹配。
- 掩盖的问题：匹配成功后写回的是补丁里的 `newLines`（`parse.ts:128-131` 把 context 行原样塞进 `oldLines` 和 `newLines`），所以那些"只是归一后才相等"的上下文行会被替换成模型写的直引号版本——补丁没点名的行被静默改写。两个仅在标点上不同的位置也会变成歧义匹配，取第一个。
- 根因：`fs-patch` 的匹配策略。归一化只用于定位、写回时保留文件原文行；或把"仅归一化匹配"作为显式结果上报，交由调用方决定。
- 置信度：高。

### H2 · `packages/guard/timeout-policy/src/index.ts:73-75`

```ts
if (timeoutOf(d.signal, TOOL_TIMEOUT) !== undefined) {
  return toolTimeoutResult(timeoutMs)
}
```

- 兜的是什么：只要本插件定时器触发过，就把 `next()` 返回的任何结果改写成结构化的 `TOOL_TIMEOUT`，保证模型总看到一个干净的"超时"。
- 掩盖的问题：代码从未校验被替换的结果确实是本插件取消的产物。工具忽略 `exec.signal` 并在到期后成功完成（副作用已落盘）时，也会被报成超时，模型据此重试一次已经生效的写操作；工具在到期后才返回的真实失败（沙箱拒绝、上游错误码）也会被替换成超时，真实原因消失。
- 根因：`timeout-policy` 的结果替换条件应先确认结果是本插件 abort 的产物（或比较完成时间与 deadline），其余原样透出并附说明；工具不响应 signal 的缺陷应在工具侧修。
- 置信度：高。

### H3 · `packages/experimental/hooks-claude-code/src/index.ts:184-186`

```ts
if (output.updatedInput !== undefined) {
  ctx.logger.warn(`hooks-claude-code: ${point} hook requested updatedInput, which is not yet honored (ignored)`)
}
```

- 兜的是什么：钩子协议里"改写工具入参"的语义没有实现，选择记一条 warn 后忽略，让 hook 调用照常返回。
- 掩盖的问题：一个用来剥掉危险 flag 或注入 `--dry-run` 的守卫钩子被静默绕过——钩子作者以为入参已被改写，DSH 用原始参数执行；唯一的痕迹是 Host 日志里一行 warn。安全类钩子的"失败开放"。
- 根因：`hook-protocol` 的 `PreToolDecision` 映射应支持替换入参；无法支持时按失败关闭（拒绝该次调用）而不是放行。
- 置信度：高。

### H4 · `packages/experimental/hooks-codex/src/index.ts:103-105`

```ts
} catch (error: unknown) {
  ctx.logger.warn(`hooks-codex: could not load hook config "${config.configPath}": ${String(error)} — no hooks registered`)
  return
}
```

- 兜的是什么：钩子配置文件读不到/解析失败时，插件照常 mount，只是不注册任何钩子。
- 掩盖的问题：坏掉的 hooks.json 等于把整套策略钩子关掉，而工具表、prompt、插件状态一切正常。这违反仓库自己的"Misconfiguration fails loud"规则；用户不会知道守卫已经离线。同文件 `:91` 的注释还写着"Validate before config parsing so a bad value cannot be hidden by its early return"，正是对这条路径的自我反驳。
- 根因：`apply` 的加载阶段——配置读取/解析失败应使插件 mount 失败，或降级为显式 `unavailable` 状态并被工具侧查到。
- 置信度：高。

### H5 · `packages/jobs/jobs-local/src/index.ts:582-585`

```ts
} catch (error: unknown) {
  failed = true
  this.selfCtx.logger.warn(`jobs: output source for ${job.id} failed; its stream stops here: ${String(error)}`)
  return { text: '', nextOffset: fromByte, lossy: false }
```

- 兜的是什么：拉取源任意一次 `read()` 抛错都被永久转成"流已耗尽"的空源，pump 继续跑到 job 自己的结算。
- 掩盖的问题：源流中途断掉后，job 仍按生产者上报的状态结算成 `completed`，ring 里只有半截输出，且 `lossy: false`、没有 gap 标记——模型读到的是一份看起来完整、实际被截断的输出，还会基于它下结论。真实故障只进 Host 日志。
- 根因：源失败应驱动 job 结算为 `failed`，或至少写入带 gap 的 lossy 标记与 `detail`；`guardSource` 不该把失败语义改写成"流停止"。
- 置信度：高。

### H6 · `packages/settings/settings/src/index.ts:250-257`

```ts
} catch (error) {
  this.ownerContext.logger.warn('settings: section %s of %s was not imported into entry %s', ...)
}
...
this.ownerContext.logger.info('settings: imported %s into profile %s', imported, profile.name)
```

- 兜的是什么：某个旧 `settings.yaml` 段落被当前组合拒绝时，循环继续，并在末尾无条件宣告整体成功。
- 掩盖的问题：`rename(path, imported)` 已在前面执行，原文件不复存在；被拒的段落只留在 `.imported` 里。用户与前端看到的是"已迁移"，实际那部分配置静默丢失，而且成功日志让后续排查很难怀疑到这里。
- 根因：收集失败段落并以结构化结果返回，成功日志只在零失败时打印；失败段落应可被用户恢复。
- 置信度：高。

### H7 · `packages/shell/tool-bash/src/background.ts:62`（同 `packages/shell/tool-pwsh/src/background.ts:64`）

```ts
: { status: 'completed', detail: `exit code: ${proc.exitCode ?? 0}`, exitCode: proc.exitCode ?? 0 }
```

- 兜的是什么：进程已结束但没有数值退出码时补上 0，让 job 终态行总有一个可读的退出码。
- 掩盖的问题：`ShellProcess.exitCode` 的 `null` 有两种含义——"被信号杀死"或"根本没报出退出码"。这里把"未报告"映射成"成功完成"，于是 spawn/基础设施故障被记成 `completed; exit code: 0`，模型和 roster 都认为命令干净通过。文件内 TODO 只承认了"无信号 kill 被别名"的一半。
- 根因：`ShellProcess` 需要显式的 infrastructure-failure 终态（TODO 指向的方向），投影处不应补 0。
- 置信度：高。

### H8 · `packages/workspace/workspace/src/spec.ts:40`

```ts
role: z.string().optional(),
export const workspaceRoleOf = (value: unknown): WorkspaceRole => value === 'super' ? 'super' : 'agent'
```

- 兜的是什么：durable 边界接受任意角色字符串，读取时统一折算成 `agent`，保证旧数据/脏数据都能读。
- 掩盖的问题：`role` 驱动 super agent 授权。写入值一旦超出两个字面量（旧格式、手工编辑、其它写入方），工作区会静默失去超级权限，而 UI 仍显示成合法角色；schema 层与读取层是两份真相，谁都没为非法值负责。同一函数还在 `entity.ts:104` 与 `api/workspace-controller/src/feed.ts:46` 各自折算一次。
- 根因：`spec.ts:40` 收成 `z.enum(['agent','super']).optional()`，durable 边界失败即大声；`workspaceRoleOf` 退化为纯默认值函数或删除。
- 置信度：高。

### H9 · `packages/web/web-deepseek-api/src/fetch.ts:53-55`

```ts
decode: (payload): WebFetchResult => {
  if (!isRecord(payload) || typeof payload.content !== 'string') throw invalidResponse()
  return { url: request.url, statusCode: 200, body: { kind: 'text', content: payload.content }, truncated: false }
```

- 兜的是什么：seam 的 `WebFetchResult` 强制要求 `statusCode` 与最终 URL，而该 API 两者都不报，于是填常量 200 和请求 URL。
- 掩盖的问题：`tool-web/src/fetch.ts` 会把它渲染成 `Fetched <url> (HTTP 200)` 并写进 fetch 卡片与 replay meta——一个从未被观测过的 HTTP 状态被当作事实持久化；目标站 404、重定向后的页面同样显示 200。本质是 `WebFetchResult` 缺少"状态未知"的表达，provider 用常量补契约缺口。
- 根因：`packages/web/web/src/types.ts` 的 `WebFetchResult` 允许状态未知/非最终 URL，`tool-web` 渲染"状态未知"，而不是在 provider 里伪造。
- 置信度：高。

### H10 · `packages/client/ui-settings/src/client/config-form.ts:200-202`

```ts
if (decoded === undefined) return
draft.status = 'ready'
draft.value = decoded
```

- 兜的是什么：新的 Host 版本到达但客户端解码失败时，把这次发布当成"没有变化"，保留上一次的值并继续显示。
- 掩盖的问题：`draft.revision` 已经推进到 Host 的新版本，值/状态却还是旧的，且快照只有 `loading | ready | unavailable`，不存在 invalid 状态——"客户端读不懂当前 Host 配置"在 UI 上完全不可见。更严重的是写入侧 `mutate()` 用这个已推进的 revision 发请求，等于在客户端从未校验过的 Host 状态上做原子修改。
- 根因：`ConfigFormSnapshot` 增加可发布的解码失败状态并挡住写入；`decode()` 里吞掉 schema envelope 失败的 catch 应区分版本偏斜。
- 置信度：高。

### H11 · `packages/experimental/im/src/tools.ts:424-425`

```ts
const id = member.id.replace(/[^\w-]/g, '')
const name = (member.name ?? '').replace(/[<>&"]/g, '')
```

- 兜的是什么：平台 user id 含 `@ : . /` 等字符时，清洗成能拼进 `<at user_id="…">` 的合法值，让 mention 总能渲染。
- 掩盖的问题：id 被静默"洗"成另一个合法 id，mention 仍然渲染正常，通知发给错误的人或无人。上游 id 格式约束缺失/适配层未校验，被输出前清洗掩盖。
- 根因：平台适配层按 id 字母表校验并失败，而不是清洗后照发。
- 置信度：高。

### H12 · `packages/mcp/mcp-client/src/oauth-credentials.ts:55`

```ts
return oauthFailure(error) ?? (error instanceof McpLocalError ? error : new McpLocalError('MCP OAuth request failed', 'MCP_OAUTH_FAILED'))
```

- 兜的是什么：所有未识别的 OAuth 错误（TypeError、DNS/代理失败、SDK 内部异常、refresh 的编程错误）统一压成同一句话，不带 `cause`，保证状态与工具结果里不泄漏上游文本。
- 掩盖的问题：OAuth 各阶段（token/refresh/callback/fetch）的真实失败原因被抹平，用户和维护者只能看到一个不含阶段信息的失败；传输层缺陷因此无法被发现。脱敏目标本可由 `redactSecrets` 完成，这里选择丢弃整条诊断。
- 根因：错误分类器保留 `cause` 与 SDK code，仅对已知密钥值调用 `redactSecrets`，而不是整体替换。
- 置信度：高。

### H13 · `packages/sandbox/sandbox/src/home-write.ts:174-181`

```ts
return [...new Set(configured
  .map(entry => expandConfiguredPath(entry, home, platform))
  .filter(path => existsSync(path))
```

- 兜的是什么：配置的 home-write 根路径不存在/盘未挂载时静默丢弃，让配置加载不失败、返回一个可用列表。
- 掩盖的问题：用户配置的根（拼错、未挂载的 D:、尚未创建的目录）被悄悄丢掉，模式实际授予的范围比配置小，后续写操作被拒且没有任何"你的配置没生效"的诊断。同一文件 `resolvedExcludePaths` 对不存在的排除项是抛错的，`roots.ts` 的 `additionalRoot` 也是抛错——只有这一处静默丢弃，`sandbox-policy/src/api.ts` 甚至已把这个丢弃当成既定事实依赖。当前 `HOME_WRITE_ENABLED=false` 使其潜伏，重新启用即生效。
- 根因：该分支应像 `additionalRoot` 一样抛 `SandboxInvalidRootError`，把"是否存在"的决定收回配置加载处。
- 置信度：高（潜伏缺陷）。

### H14 · `packages/ssh/fs-ssh/src/index.ts:127-131`

```ts
try { return await this.ctx.ssh.request(method, params, schema, signal) } catch (error) {
  if (error instanceof RemoteOperationError && error.code !== undefined && errorCodes.has(error.code)) {
...
  throw new FsError(..., signal?.aborted ? 'FS_ABORTED' : 'FS_IO_ERROR', { cause: error })
```

- 兜的是什么：远端调用抛出的任何异常都翻译成 `FsError`，让上层始终能按 `FsErrorCode` 处理。
- 掩盖的问题：连接断开、helper 崩溃、RPC 帧/协议校验失败、超时——都不是文件系统问题——全被压成 `FS_IO_ERROR`，外观与"磁盘 I/O 失败"一样。调用方无法区分"远端不可达"和"这次写文件失败"，也不会触发连接级处置。
- 根因：`call` 只应翻译 `RemoteOperationError` 且码在 FS 码域内的情形，传输/协议类错误原样上抛。
- 置信度：高。

### H15 · `packages/subprocess/subprocess-local/src/spawn-runner.ts:105-109`

```ts
const code = WINDOWS_SPAWN_ERROR_CODES.get(error.win32Code) ?? 'UNKNOWN'
...
return nodeSpawnError('spawn', code)
```

- 兜的是什么：Win32 错误码映射不到时给一个占位值，保证跨进程错误记录字段齐全。
- 掩盖的问题：未映射的真实失败（如 8/ERROR_NOT_ENOUGH_MEMORY、1450 等）变成 `spawn UNKNOWN`，数值 `win32Code` 与 `errorText` 原文都在序列化时丢失（`runner-protocol.ts` 没有该字段），用户得到一条无法定位的错误。手写码表与 libuv 的 errno 映射是第二份真相，缺项时静默降级。
- 根因：错误记录保留 `win32Code`/原文；码表从单一映射派生，缺项时报原始码而不是 `UNKNOWN`。
- 置信度：高。

---

## 中置信（39 条）

### M1 · `packages/shell/shell/src/render.ts:42`（客户端同构 `packages/client/ui-tool/src/client/tool/models/terminal-card-model.ts:298`）

```ts
return { body: text, exitCode: 0 }
```

- 兜的是什么：`parseExitStatus` 是 Host `presentResult` 的唯一数据来源，靠正则从渲染文本反解退出状态，没有 marker 就默认 0。
- 掩盖的问题：结构化退出状态从未随内容落盘（doc 自述 "Replay only retains the rendered content text"），正文成为影子真相。任何末行没有 marker 的结果——被截断、旧版本渲染、正文恰好以 marker 形状结尾——都显示成"退出码 0"。两份实现还接受不同的 marker 集合（客户端认 `-[0-9]|null`，Host 只认 `\d+`），同一事实在两侧各说各话。
- 根因：重放/呈现读取持久化的结构化退出状态，而不是对渲染文本做正则逆运算；marker 解析只留一份。
- 置信度：中。

### M2 · `packages/lsp/lsp-stdio/src/index.ts:318-325`

```ts
// A selected child can have died while idle or fail during the next write. Queries are
// read-only, so replace that transport once and retry transparently after clean disposal.
if (!canRetryTransport || !instance.isTransportFailure(queryOutcome.reason)) {
```

- 兜的是什么：语言服务器进程已死/启动失败时，换一个新实例重跑同一次查询，让调用方看到"查询成功"。
- 掩盖的问题：`instance.ts` 保留了 `launchFailure`、`stderrTail` 供诊断，这里把结论直接丢弃再重试，于是"服务器每次查询前后退出/OOM/启动失败"完全不可见（既不抛错也不 warn），只剩没人读的诊断字段。工具结果是可信的假象。
- 根因：重试分支把被替换的传输失败（含 stderr tail）作为告警或结构化失败上报，让"服务器不稳定"成为可见事实。
- 置信度：中。

### M3 · `packages/goal/command-goal/src/index.ts:181-186`

```ts
if (error instanceof GoalError && error.code !== 'GOAL_STATE_CORRUPT') {
  return { kind: 'error',
    text: 'The goal command is not valid for the current state. Run /goal to view available commands.' }
```

- 兜的是什么：把域层写好的可操作诊断（轮次预算耗尽、`GOAL_STALE_REVISION`、`GOAL_NOT_FOUND`）替换成一句"对当前状态无效"。
- 掩盖的问题：最能定位问题的两类失败（256 轮耗尽、`/goal resume` 永远失败）看起来只是"命令用错了"，用户与模型都被导向错误方向；同时掩盖了 `/goal` 命令未按 code 分流这件事本身。
- 根因：该 catch 直接呈现 `error.message`，或对 `GOAL_INVALID_TRANSITION`/`GOAL_STALE_REVISION` 分别给命令提示。
- 置信度：中。

### M4 · `packages/goal/tool-goal/src/index.ts:140-142`

```ts
function hasRoundCap(value: number | undefined): value is number {
  return value !== undefined && value !== 0
}
```

- 兜的是什么：把模型显式给的 `max_goal_rounds: 0`（以及空串）当成"没给"，丢弃后照常编辑。
- 掩盖的问题：`edit` 携带合法 objective 与 `max_goal_rounds: 0` 时，0 被静默丢弃、编辑成功并返回新 revision，模型以为上限已改而实际未变。真正的 0 应由 schema 的 `minimum: 1` 或域层校验拒绝。
- 根因：参数 schema 声明最小值，或在工具内显式报错，而不是在 `hasRoundCap`/`hasText` 里重新解释模型输入。
- 置信度：中。

### M5 · `packages/web/web/src/index.ts:299-301`

```ts
try { provider = select() }
catch (_selectionFailure) { return true /* The operation surfaces the same failure when called. */ }
return await provider.ready?.(llmProvider) ?? true
```

- 兜的是什么：`searchReady()`/`fetchReady()` 在选不出 provider（缺失/歧义/未就绪）时回答 true，让工具声明不因就绪检查失败而中断。
- 掩盖的问题：readiness 名义上回答"选中的 provider 能否为该路由认证"，实际在选择失败时回答"能"。上层 `tool-web` 用它决定工具是否对该 Agent 可见，于是"没有可用的 web provider"与"provider 已就绪"表现相同，模型看到不可用的工具。
- 根因：readiness 需要区分"选择失败"与"未就绪"，或由调用方同时取得失败原因；返回 true 的镜像默认值应删除。
- 置信度：中。

### M6 · `packages/web/tool-web/src/readiness.ts:47-53`

```ts
} catch (error: unknown) {
  if (!failing.has(latest.provider)) { failing.add(latest.provider); report('warn', …) }
}
if (!closed && checks.get(agent) === latest) registry.set(agent, available ? [tool.name] : [])
```

- 兜的是什么：`ready()` 抛错（凭据读取失败、路由设置不解析）时把 `available` 留在 false，工具连同 system-prompt 段落一起从该 Agent 消失。
- 掩盖的问题：`web_search`/`web_fetch` 无声消失，模型只看到"没有这个工具"，无法告诉用户"凭据坏了"；真实故障只剩一条 Host 日志（且同一 provider 只报一次）。这与 `index.ts` 文档"enabled 工具在 provider 不可用时仍可见、调用时报错"相反。
- 根因：失败应表达为"工具保留但调用失败"并在模型可见处给出原因，而不是摘掉工具。
- 置信度：中。

### M7 · `packages/host/open-in-app/src/index.ts:129-136`

```ts
try { return await ctx.subprocess.resolveExecutable(name) } catch {
  // Swallows the provider's not-found rejection: for detection, a name
  // that does not resolve has exactly one meaning — unavailable.
  return null
```

- 兜的是什么：注释声称只吞"名字不在 PATH"的拒绝，但 catch 无类型判别，任何失败都折叠成 `null`。
- 掩盖的问题：subprocess 能力被卸载、PATH 读取被沙箱拒绝、provider 内部抛错，全部表现为"这个编辑器没装"，菜单静默少一项，用户与日志都无从区分。同类 `resolver.ts:178` 的 `output()` 把 spawn 失败/非零退出/超时统一成 `null`。
- 根因：`resolveExecutable` 的失败词汇表——只有"未找到"返回 `null`，其余抛 coded error；消费者只把 null 当未安装。
- 置信度：中。

### M8 · `packages/host/plugin-inventory/src/index.ts:31-48`

```ts
/** Runtime mirror: FiberState is a cross-package const enum. */
const FIBER_STATE = { PENDING: 0 as FiberState.PENDING, LOADING: 1 as FiberState.LOADING, ...
```

- 兜的是什么：vendor 的 `FiberState` 没有运行时值，这里手抄 0..5 六个数字来投影插件状态。
- 掩盖的问题：vendor 一旦调整枚举成员次序（`DISPOSED`/`UNLOADING` 仅差 4/5），`FIBER_PHASE` 会把"已卸载"显示成"卸载中"；`satisfies Record<FiberState, …>` 只校验键集合、不校验数值，编译期不会报警。
- 根因：vendor 导出可用的运行时状态表（如 `fiberStateName()`），消费者不再镜像数值。
- 置信度：中。

### M9 · `packages/sdk/protocol/src/transport.ts:209-215`

```ts
try {
  message = JSON.parse(line)
} catch {
  // Only JSON syntax errors reach this catch; malformed peer lines are ignored.
  return
}
```

- 兜的是什么：非 JSON 行、非对象帧、以及三个分支都不匹配的帧全部丢弃，传输继续跑。
- 掩盖的问题：stdio JSON-RPC 与子进程 stdout 共用一条流，运行时任何一次 `console.log` 都会污染通道；被丢弃的行本应立刻报协议错误，现在退化成"请求一直等到 timeout"，线上表现为随机挂起，根因（谁在往 stdout 写）永远不暴露。
- 根因：无法识别的帧作为协议失败上报（可脱敏），子进程侧强制 stdout 只承载协议。
- 置信度：中。

### M10 · `packages/subagent/subagent/src/list-children.ts:111`

```ts
reason: code === 'SESSION_QUERY_CORRUPT_SESSION' || code === 'SESSION_QUERY_SOURCE_CONFLICT'
  ? 'corrupt' : 'unavailable',
```

- 兜的是什么：列子代理时分支读取失败不抛出，转成诊断条目，并用字符串比较判定"损坏"还是"不可用"。
- 掩盖的问题：`SESSION_QUERY_*` 码的归属是 `session-query` 包，这里是一份影子真相。该包新增/改名损坏码时，此处会把"损坏"静默降级为"不可用"；所有非 `SubagentError` 的异常（含编程缺陷）也都被归到 unavailable 并丢掉 message。
- 根因：改用 `SessionQueryError`/错误码常量或按 `instanceof` 分类，让映射只有一处。
- 置信度：中。

### M11 · `packages/schedule/schedule/src/runtime.ts:315-316`

```ts
this.ctx.logger.warn(`schedule: reminders ${JSON.stringify(ids)} were not acknowledged: ${String(error)}`)
return pending.filter(member => Date.parse(member.record.scheduledAt) <= failedAt).map(member => member.record.id)
```

- 兜的是什么：`deliverDue` 的兜底 catch 把失败组算成"仍到期"返回，`drive()` 随后把这些 id 排除在 `next` 之外并取消定时器。
- 掩盖的问题：投递失败对用户不可见（仅 Host 日志），任务以过期 `scheduledAt` 留在存储里且不带错误字段；重试完全依赖后续无关的 `requestDrive()`。若全部到期任务都失败，定时器被取消，AGENTS.md 要求的"报告失败"只剩日志。
- 根因：投递失败写回任务可见状态并 arm 明确的下次尝试点，而不是靠外部触发。
- 置信度：中。

### M12 · `packages/mcp/mcp-client/src/tools.ts:203-205`

```ts
const response = client.getServerCapabilities()?.tools === undefined
  ? { tools: [] }
  : await client.listTools(undefined, { cacheMode: 'refresh', signal: opts.signal })
```

- 兜的是什么：服务器未在 `initialize` 声明 `tools` 能力时，伪造一个空 `tools` 页面替代请求。
- 掩盖的问题：有工具但未声明能力的服务器（或能力解析失败的客户端）被报成"连接成功、0 个工具"，与"本来就没有工具"完全不可区分；同一事实在 `probe.ts` 又独立判断一次（能力读取两处）。
- 根因：能力判定集中一处，未声明时产出可见诊断（status/lastError），而不是伪造空列表。
- 置信度：中。

### M13 · `packages/mcp/mcp-client/src/tool-loading.ts:168-173`

```ts
} catch (error) {
  loads.names.delete(name)
  this.ctx.logger.error(`mcp-client(${this.serverName}): could not restore loaded tool "${name}" for an agent: ${String(error)}`)
}
```

- 兜的是什么：新工具代发布时逐个恢复各 agent 已加载的工具，失败只记日志并删掉名字。
- 掩盖的问题：模型在会话中途"已经加载"的工具会无声消失（冲突/注册失败），没有任何面向模型的报告；system-prompt 仍列着它，模型下一次调用直接 unknown tool。
- 根因：整代一致性——恢复失败应回滚整代或产出可见失败，而不是逐条吞掉。
- 置信度：中。

### M14 · `packages/skill/skill-filesystem/src/index.ts:748-750`

```ts
const parsed = await parseSkillFile(locator.path, ctx, undefined, root.trustedHost === true)
if (parsed === undefined) continue
```

- 兜的是什么：YAML 非法、缺 `name`/`description`、invocation 非法的技能文件被跳过，只在 Host 日志留一行。
- 掩盖的问题：用户写坏的技能从技能目录凭空蒸发，UI/模型无法区分"没有这个技能"和"这个技能解析失败"；`list()` 的 `complete` 仍为 true，目录自称完整。
- 根因：per-entry 解析失败进入 `SkillProviderObservation`（诊断项或 `complete: false`），由上层渲染原因。
- 置信度：中。

### M15 · `packages/connector/dingtalk/src/account.ts:31`

```ts
if (!status.authenticated) return { state: status.reason !== undefined && INCONCLUSIVE.has(status.reason) ? 'unverified' : 'signed-out' }
```

- 兜的是什么：只有白名单里的 reason 才算"未验证"，其余一律落到"已登出"。
- 掩盖的问题：dws 本地状态损坏的新形态（未来新增的任意 reason）被呈现为"未连接 + 去登录"，用户按提示重登会掩盖本地状态问题；同仓 feishu 对未知 status 用 `unverified`、wecom 未知即抛错，三处三套语义。
- 根因：未知 reason 落到 `unverified`，reason→状态的映射收敛到一处。
- 置信度：中。

### M16 · `packages/workspace/workspace/src/index.ts:860-866`

```ts
if (fullyQualifiedWorkspacePath(header.cwd)
  && error instanceof Error && 'code' in error && error.code === 'ENOENT') {
  this.missingSessionPaths.add(header.id)
}
this.invalidSessionPaths.set(header.id, `cwd '${header.cwd}' does not resolve`)
```

- 兜的是什么：`realpath`/`stat` 的任何失败（EACCES、ELOOP、EMFILE、EIO）都记录成同一句"cwd 不解析"，会话从工作区 `sessionIds` 里消失。
- 掩盖的问题：权限或 IO 故障与"目录真被删了"表现完全一致，会话从 UI 里静默消失，只剩一条误导性的启动期 warn；`invalidSessionPaths` 只存一个字符串，错误码永久丢失。
- 根因：按 `error.code` 分类，非 ENOENT 的失败保留原始原因或向上失败。
- 置信度：中。

### M17 · `packages/client/ui-tool/src/client/tool/models/control-details-model.ts:236`

```ts
case 'job_kill':
  if (text === `requested cancellation of job ${target}`) return receipt(target, { label: t('detail.receipt.cancel'), ...
```

- 兜的是什么：`job_output`/`job_kill`/`terminal_read`/`terminal_signal`/`terminal_close` 没有 JSON meta 分支，卡片结构完全靠全等比对模型可见英文正文来复原。
- 掩盖的问题：这些工具把状态与实体混在给人读的句子里返回，客户端用一份"影子契约"（英文措辞 + 正则）重建它。工具侧任何措辞调整都不会失败、不会告警，只是静默降级成原始文本卡片。
- 根因：这几个工具在结果 metadata 里返回结构化字段，客户端删掉正文比对分支。
- 置信度：中。

### M18 · `packages/client/ui-renderer/src/client/registry.ts:270`

```ts
if ((error as { code?: unknown } | null)?.code === 'INACTIVE_EFFECT') {
  stop()
  return
}
```

- 兜的是什么：`ctx.effect(...)` 因 fiber 已不活跃抛错时，停掉注入控制器并返回；相邻分支对其它错误是 `queueMicrotask(() => { throw failure })`。
- 掩盖的问题：这是唯一一种"贡献彻底消失但无人知情"的路径——父级 slot 的注入注册被撤销，子 slot 静默不渲染。用错误码字符串嗅探分类，任何携带同名字段的错误都会被误判为良性；`packages/api/remote-access/src/client/when-allowed.ts:70` 是同一份吞法的第二份拷贝。
- 根因：用 disposal 状态判断"owner 正在消亡"，其余走响亮路径并至少打一条含 slot key 的 warn。
- 置信度：中。

### M19 · `packages/client/ui-agent-preset/src/client/settings-store.ts:76`

```ts
if (result.error.code === 'gateway/invocation-unavailable') return { ok: true, value: EMPTY_ROSTER }
```

- 兜的是什么：gateway 不可用被转成"空名册成功"，注释明说这与"已挂载但未配置 root 的服务"返回同一个空名册。
- 掩盖的问题：服务没装（可接受）与服务装了但调用不通（真实故障）压成一种展示，后者表现为"没有可选预设"，`beginRosterRead` 永远不会写 `status: 'error'`。
- 根因：区分能力缺席（`ctx.get('agentPresets') === undefined`）与调用失败，后者走 `{ ok: false }`。
- 置信度：中。

### M20 · `packages/client/ui-sidebar/src/client/index.ts:54`

```ts
const workspaceNavigation = ctx.get('uiWorkspace') as unknown as WorkspaceNavigation
```

- 兜的是什么：就地声明只含 `startSession` 的本地接口，再把 `uiWorkspace` 服务整体 cast 过去。
- 掩盖的问题：`uiWorkspace` 的发布契约里没有（或不匹配）`startSession`，否则不需要 cast。workspace 插件一旦重命名/改签名，这里继续编译通过，故障推迟到用户点"New Session"时。
- 根因：`ui-workspace` 在服务类型上正式声明 `startSession`，`ui-sidebar` 直接注入并按类型使用。
- 置信度：中。

### M21 · `packages/interaction/permission-presets/src/index.ts:570`

```ts
sandbox: knobs.sandbox ?? this.ctx.shell.sandboxMode as SandboxMode,
approval: knobs.approval ?? this.ctx.approval.config.policy ?? 'ask',
```

- 兜的是什么：会话投影缺 sandbox/approval 旋钮时，用进程当前的环境值顶上；同一条式子还在 476、298、496 三处重复。
- 掩盖的问题：没有旋钮事件的会话（恢复的旧会话、读取器注册晚于创建）会把进程默认当成自己的权限展示；`apply()` 的补偿路径会把这份借用来的 `before` 作为补偿事件写回，伪造出一条该会话从未选择过的持久权限事实。缺旋钮这件事被四处兜底共同隐藏。
- 根因：一处 `effectivePermission(state)` 供 view/derive/apply 共用，缺旋钮视为需要修复的状态而非可默认值。
- 置信度：中。

### M22 · `packages/account/deepseek-account/src/details.ts:75`

```ts
catch (error) {
  if (error instanceof AccountUnauthorizedError) throw error
  return { status: 'failed' }
```

- 兜的是什么：除 401 外的所有异常（网络、超时、`PlatformAuthError('protocol')`）统一转成 `status: 'failed'`，保证账户面板不会崩。
- 掩盖的问题：schema 拒绝（Platform 接口字段漂移）与一次网络抖动在 UI 上完全等同，页面无法区分"稍后重试有效"和"产品契约已坏"，诊断只写进 console。
- 根因：`status: 'failed'` 携带 reason（network/protocol/storage），由 `readAccountDetail` 分类。
- 置信度：中。

### M23 · `packages/terminal/terminal-bash/src/session.ts:532`

```ts
this.transportFailure ??= failure
this.statusValue = { kind: 'exited', exitCode: null, signal: null }
```

- 兜的是什么：PTY 传输失败时也要有一个合法的 `TerminalSessionStatus`，让 `status()` 与列表不崩。
- 掩盖的问题：`status()` 是"会话现状"的唯一公开来源，却把传输失败（node-pty 报错、远端 socket 断）登记为"已退出、码/信号未知"；同一对 `null/null` 又承担"被未知信号杀死"的语义。事后查状态的消费者无法区分"跑完退出了"和"PTY 挂了"。
- 根因：`TerminalSessionStatus` 增加 `failed` 变体（或把 `transportFailure` 提升为状态字段）。
- 置信度：中。

### M24 · `packages/subprocess/subprocess-local/src/index.ts:349`

```ts
running: () => handle?.running ?? true,
```

- 兜的是什么：owner 可能在 handle 发布前查询存活，`?.` 避免崩溃，默认回答"存活"。
- 掩盖的问题：对"尚不存在的进程"报告 true；teardown 用它判断范围是否已消失时会持续等待并最终依赖别的兜底路径收尾，而不是暴露"handle 发布前就有人查存活"这一生命周期竞态。
- 根因：给"未发布"一个明确状态，或在发布后才把 owner 接到 handle 上。
- 置信度：中。

### M25 · `packages/ssh/ssh/src/helper-processes.ts:310`

```ts
if (record.terminal !== undefined) { await record.terminal.terminate(); return true }
```

- 兜的是什么：没有普通进程句柄时，终止终端后直接回答"拥有的进程范围已空"。
- 掩盖的问题：`wait()` 的返回值定义为"范围是否为空"，但这里只观察到 PTY 顶层进程被终止，从未观察其子进程；在 fallback 包含（无 scope 的宿主）下 shell 派生的子进程仍然活着，helper 却对客户端宣称范围已空。
- 根因：返回终端实际的驱逐/结算观察，无观察能力时如实返回不可判定。
- 置信度：中。

### M26 · `packages/deliverables/workspace-changes/src/index.ts:77`

```ts
executable = await ctx.subprocess.resolveExecutable('git', undefined, signal)
} catch {
  return null
```

- 兜的是什么：git 解析的任何异常都当作"没有 git"，上层走"只列文件工具改动"（仅 info 日志）。
- 掩盖的问题：一轮对话的变更清单会退化成只含文件工具编辑（漏掉 `pnpm`、脚本、外部进程改的文件），界面看起来完全正常；用户无法区分"仓库里没有 git"和"git 解析坏了"。`probe.done.catch(() => ({ exitCode: null }))` 同式。
- 根因：区分 ENOENT（真缺失）与其他失败（上报或让 baseline 走 `'failed'` 分支）。
- 置信度：中。

### M27 · `packages/spill/spill-local/src/store.ts:112`

```ts
for (;;) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  try {
    handle = await open(path, 'wx', 0o600)
```

- 兜的是什么：`open` 报 ENOENT（目录刚被删）就无限重建目录再试，写"总能成功"。
- 掩盖的问题：清扫逻辑把每个发现的 `dsh-spill-*` 都标成可删除，进程 B 启动时可能清掉进程 A 正在使用的默认根；A 的写入靠这个重试循环"续命"，同一 Session 的 spill 文件散落在被删后重建的目录里，旧 locator 静默失效，而工具层只看到"写成功"。该多进程结论为代码对照推得，未在真实双进程环境复现。
- 根因：判定 spill 根是否属于活进程（owner 锁/pid 标记），重试退化为"上报根被外部删除"的显式错误。
- 置信度：中（结论待复现）。

### M28 · `packages/session-query/session-log-export/src/markdown.ts:151`

```ts
if (entry === undefined) {
  entry = { kind: 'tool', name: 'unknown', arguments: '', result: undefined }
```

- 兜的是什么：`tool/result` 找不到对应 `tool/call` 时，合成一条 `unknown` 工具记录，让导出继续渲染。
- 掩盖的问题：正常 committed log 里 `tool/call` 一定在前，这条兜底掩盖的是日志/投影真的丢了 `tool/call`（surface 过滤、fork 前缀截断、compaction 替换）。导出的 Markdown 读起来"完整"，但读者看到的是编造的记录。
- 根因：不伪造；显式标注"该调用在日志中缺失"，或查清 `tool/call` 为何丢失。
- 置信度：中。

### M29 · `packages/storage/storage-sqlite/src/schema.ts:79`

```ts
db.exec(`PRAGMA journal_mode = ${journalMode.toUpperCase()}`)
```

- 兜的是什么：把配置的日志模式"应用"掉就走，`db.exec` 丢弃返回行。
- 掩盖的问题：SQLite 在网络挂载、不支持共享内存的 Windows 目录等场景会静默保留原模式并返回实际模式；`wal` 配置实际跑成 `delete` 没有任何日志，durability 声明与实际不符——正是文件头注释想禁止的降级。
- 根因：读回实际模式并与请求比较，不一致即 `StorageError`（或 open 阶段显式上报）。
- 置信度：中。

### M30 · `packages/storage/storage-domain/src/index.ts:131`

```ts
if (spec.invalidRecords !== 'backup-and-skip' || unit.backupRecord === undefined) throw error
const moved = await unit.backupRecord(table, key)
```

- 兜的是什么：声明了 `backup-and-skip` 的域把 schema 校验失败的记录改名成 `.bak`，只留一条 error 日志，域正常打开。
- 掩盖的问题："写入方与 schema 不一致"这一上游缺陷被降级成日志，用户侧表现为某个 Session 的缓存/元数据静默消失（下次 checkpoint 重建出另一份结果），没有面向用户的信号。
- 根因：区分"旧格式"与"当前版本写入即非法"，后者必须失败；开关带计数/健康状态随域暴露。
- 置信度：中。

### M31 · `packages/fs/tool-fs/src/write.ts:149`

```ts
const diffs = diffsFromMeta(result.meta)
  ?? [{ path: pathFromMeta(result.meta) ?? args.file_path, oldText: null, newText: args.content }]
```

- 兜的是什么：meta 里没有可用 diff 时，用 args 与整文件内容伪造一个"新增"diff。
- 掩盖的问题：`operation: 'create' | 'update'` 本就是为区分"创建"与"无改动覆盖"存在的，`diffsFromMeta` 丢掉该字段、空 diff 一律返回 undefined，于是没有改变任何内容的覆盖写在卡片上显示成整文件全新增，审计者看不出"这次写其实什么都没改"。
- 根因：meta 收窄返回 `{ diffs, operation }`，按 operation 走"无改动"文案。
- 置信度：中。

### M32 · `packages/document/tool-document/src/index.ts:342`

```ts
const { inputModalities = [] } = await llm.resolveModelInfo(provider, model, signal)
if (!inputModalities.includes('image')) {
```

- 兜的是什么：能力元数据缺失时补 `[]`，然后走"模型不接受图片"的拒绝文案。
- 掩盖的问题：真实状态是"该 provider/model 的元数据不全，能力未知"，却被报告成"这个模型不支持图片"，用户据此换模型，缺陷在模型信息表里；错误码从此同时表示两件不同的事。
- 根因：区分 `undefined`（未知）与 `[]`（明确不支持）。
- 置信度：中。

### M33 · `packages/sandbox/sandbox-local/src/index.ts:759-764`

```ts
const builtEntry = this.internals.windowsAclRunnerEntry ?? fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-sandbox-windows-acl/runner'))
if (existsSync(builtEntry)) return [process.execPath, builtEntry]
const sourceEntry = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-sandbox-windows-acl/src/runner.ts'))
```

- 兜的是什么：`lib/runner.js` 不在时，自动用 tsx + 相对 `../../../../tsconfig.base.json` 启动源码版 runner。
- 掩盖的问题：发布包装漏了 runner 产物会被伪装成"开发模式可用"；安装布局里该 tsconfig 不存在，runner 在打印 `windows-acl-run:` 前就死了，退出码与 stderr 都不带签名，`RUNNER_FAILURE_RULES` 匹配不到，失败被归因为"被包裹的命令失败"而不是"沙箱 runner 没起来"。
- 根因：源码分支只作测试钩子；生产路径 `existsSync` 为假时抛 `SandboxPreparationError`。
- 置信度：中。

### M34 · `packages/sandbox/sandbox-policy/src/api.ts:446-452`

```ts
} catch (error: unknown) {
  this.ctx.logger.warn('sandbox-policy: an fs writable-roots provider failed: %s', String(error))
  continue
}
```

- 兜的是什么：provider 抛错或返回 undefined 时，解析继续，`fsAdditionalWritableRoots` 少一项。
- 掩盖的问题：坏掉的 capability provider 会让本该授予的目录消失，写入随后被 fs 围栏拒绝，模型看到的是 `sandboxDenialMarker` + `escalationHintMarker`——把一个 provider 缺陷伪装成策略拒绝，并主动诱导升权。这是本线最接近"沙箱拒绝后换路再试"的一类。
- 根因：provider 失败携带"该 grant 缺失"进入 `resolve()` 结果或直接失败；至少不该以非拒绝的形式出现。
- 置信度：中。

### M35 · `packages/sandbox/sandbox-policy/src/api.ts:383-384`

```ts
const cwd = this.ctx.get('workingDirectory')?.get(session) ?? session.header.cwd
if (cwd === undefined) return this.workspaceRoot
```

- 兜的是什么：Session 记录不到工作目录时，退回部署级 `workspaceRoot`（`process.cwd()`）。
- 掩盖的问题：执行边界从会话真实目录变成服务进程目录，而 `renderPolicyContext` 仍把该根作为"the session workspace"写进模型上下文——模型被告知一个它实际无权写入的目录是自己的工作区。
- 根因：会话存在却没有 cwd 时应抛结构化错误，部署级 fallback 只留给 `session === undefined`。
- 置信度：中。

### M36 · `packages/shell/tool-bash/src/index.ts:356-364`

```ts
view = await registry.wait(attached.id, timeoutMs, owner, exec.signal)
} catch {
  await stop('tool call aborted')
  throw toolAborted()
```

- 兜的是什么：`registry.wait` 一 reject 就当作"调用方自己中止"，把命令停掉并返回标准中止结果。
- 掩盖的问题：注释断言"wait 只会在调用方 abort 时 reject"，但这是未校验的不变式。作业不存在/已被移除、registry 内部错误都会被改写成 `toolAborted()`，而 prompt 又告诉模型"被中止就不要重试"——真实注册表故障对模型和用户同时隐身。
- 根因：区分 abort 与其它失败（`exec.signal.aborted` 判断），其它原样上抛。
- 置信度：中。

### M37 · `packages/terminal/terminal-bash/src/sanitize.ts:136-140`

```ts
if (Buffer.byteLength(this.pending) <= this.maxPendingBytes) return
this.discardMode = this.pending[1] === ']' ? 'osc' : 'csi'
this.pending = ''
```

- 兜的是什么：给未闭合的转义序列一个内存上界，超界就丢弃缓冲并"猜"一个丢弃模式继续解析。
- 掩盖的问题：丢弃发生在输出流中间，`push()` 返回值里没有 `lossy`/丢字节字段（对比 jobs 环形缓冲有 lossy），滚屏少一整块输出而读端无从知晓；`discardMode` 只看第二个字节，猜错时会把后续正常输出的首字节当序列终止符吃掉。
- 根因：`SanitizedChunk` 增加丢字节计数/lossy 标记并向上暴露，用显式状态机记录序列类型。
- 置信度：中。

### M38 · `packages/experimental/environment-ssh-config/src/index.ts:124-129`

```ts
} catch (error) { failure = error }
if (current === undefined) ctx.logger.warn('Keeping the SSH Host aliases discovered before the last change: %s', failure)
```

- 兜的是什么：重新发现 ssh config 失败时保留旧别名集合。
- 掩盖的问题：`~/.ssh/config` 语法错或权限坏导致 rediscovery 失败后，已删除的 Host 别名继续提供可用的 environment，新增的却永远不出现——配置编辑"看起来生效了"，实际停留在旧快照。
- 根因：发现失败时把配置来源标记为 stale 并对受影响别名报错。
- 置信度：中。

### M39 · `packages/experimental/im/src/outputs.ts:79-85`

```ts
this.ctx.on('interaction/button', (session) => {
  try { this.button(session) } catch (error: unknown) {
    this.ctx.logger.warn('IM button click was not handled: %s', String(error))
```

- 兜的是什么：按钮点击处理抛错不要让 emit 炸掉，失败只记日志。
- 掩盖的问题：相邻的 `interaction/select`、`check`、`reaction-*` 都走统一的 `guarded()`，只有 button 手写一份 try/catch；失败后用户点按钮没有任何反馈（连一句"操作失败"都不回），只剩服务器日志。这种不对称说明 button 路径确有别的行为没有被统一。
- 根因：`button()` 自身把失败变成可见回复，并合并回 `guarded()`。
- 置信度：中。

---

## 低置信（8 条）

### L1 · `packages/settings/settings/src/index.ts:205`

```ts
shell: process.platform === 'win32' ? 'pwsh-sandbox' : 'bash-sandbox',
```

- 兜的是什么：把已删除的 `settings.yaml` 段落名映射到"当前承载它的插件入口 id"，用平台判断补齐。
- 掩盖的问题：这是第二份真相——真正的真相是 base/各 bundle 实际组成了哪个 shell executor。组合一变或入口重命名，映射会给出不存在的 id，`update` 抛错后被 H6 的 catch 吞掉，用户旧配置静默丢失。
- 根因：映射来自被迁移入口自身的声明，`LEGACY_SECTION_ENTRIES` 不该内嵌平台判断。
- 置信度：低。

### L2 · `packages/client/shortcuts/src/binding.ts:76`

```ts
const key = keyNames[binding.code] ?? binding.code.replace(/^(Key|Digit)/u, '')
```

- 兜的是什么：键帽名表未覆盖的 code 用"去掉 Key/Digit 前缀"的方式猜一个可读名。
- 掩盖的问题：`F13`、`NumpadAdd`、`IntlBackslash` 等会原样显示 DOM 标识给用户，`ariaKey` 也沿用它——键帽表的缺项被伪装成"已本地化"。同一表达式抄了两份。
- 根因：单一 `keycap(code)` 函数，未知 code 走显式的"未收录键"呈现，并用门禁要求键帽表覆盖允许绑定的 code。
- 置信度：低。

### L3 · `packages/client/locale/src/client/index.ts:476`

```ts
return template.replace(/\{(\w+)\}/g, (match, name: string) =>
  name in params ? String(params[name]) : match)
```

- 兜的是什么：调用方漏传参数时保留占位符原文，避免抛错。
- 掩盖的问题：调用方 bug 在界面上长成 `3 / {maxGoalRounds}` 这种半句，既不报错也不会被现有测试命中；参数契约缺失不会在任何加载期暴露。
- 根因：`bind()` 已按 namespace 收窄 key 类型，参数类型应同步收窄，漏传成为编译错误。
- 置信度：低。

### L4 · `packages/connector/cli-account/src/text.ts:13`

```ts
const fill = (template: string): string => template.replace(/\{(\w+)\}/g, (placeholder, name: string) => params[name] ?? placeholder)
```

- 兜的是什么：presenter 少传参数时把字面量 `{name}` 交给浏览器渲染。
- 掩盖的问题：插件页会出现 `已连接为 {name}` 这类半渲染文本，唯一发现方式是有人去看那个页面；同文件还把 `en` 重算一遍，说明该处默认值逻辑已无人复核。
- 根因：加载期校验每个 key 的占位符集合与调用方参数集合一致，缺失直接抛错。
- 置信度：低。

### L5 · `packages/extensions/cordis-client-runner/src/client/evaluator.ts:134`

```ts
if (level !== 'error') return
noteError(args.map(errorText).join(' ').slice(0, 500))
```

- 兜的是什么：为避免把大段文本塞进加载报告而截断，截断后仍当作完整诊断继续。
- 掩盖的问题：常见的"错误在 JSON 中段"（长报错、堆栈在 message 之后）被切掉，模型据此改代码改错方向；截断没有 "…truncated" 标记，读者不知道信息已丢失。
- 根因：报告契约要么完整保留到结构化字段，要么显式标注被截断并给出长度。
- 置信度：低。

### L6 · `packages/fs/fs-local/src/win32.ts:67`

```ts
default:
  return 'EIO'
```

- 兜的是什么：只映射 FILE_NOT_FOUND/PATH_NOT_FOUND/ACCESS_DENIED，其余全部变成 `EIO`。
- 掩盖的问题：原子替换失败时用户看到的是"cannot write … I/O error"，而不是"文件被其他进程占用"或"磁盘已满"；`FS_IO_ERROR` 变成垃圾桶码。
- 根因：扩展映射（至少 SHARING_VIOLATION/DISK_FULL/NOT_SAME_DEVICE），未知码保留 `win32Code` 进入用户可见文本。
- 置信度：低。

### L7 · `packages/fs/tool-fs/src/read-image.ts:352`

```ts
const mediaType = declared ?? sniffImageMediaType(data)
```

- 兜的是什么：路径扩展名能推出媒体类型时就不看字节，直接按 `declared` 存附件。
- 掩盖的问题：`.png` 里其实是 JPEG 时附件被登记成 `image/png` 却装着 JPEG 字节，下游 probe/归一化报"图片损坏"，而不是"扩展名与内容不符"。
- 根因：`declared` 存在时仍嗅探一次并比对，不一致按专门的 mismatch 码拒绝。
- 置信度：低。

### L8 · `packages/guard/repeat-tool-reminder/src/index.ts:163`

```ts
return [ours, ...theirs ?? []]
```

- 兜的是什么：waterfall 监听器的下游上下文缺失时补空数组。
- 掩盖的问题：`theirs` 在类型上是必填；补默认值意味着"没有下游上下文"和"下游给了空数组"不可区分，重复提醒拼接失败时不会有任何信号。
- 根因：接受必填参数并删掉 `?? []`；若确实允许缺席，用显式可选语义表达。
- 置信度：低。

---

## 统计

| 置信度 | 条数 |
| --- | --- |
| 高 | 15 |
| 中 | 39 |
| 低 | 8 |
| **合计** | **62** |

按主题：

- 输出/投影层编造事实：伪造退出码（H7、M1）、伪造 HTTP 200（H9）、导入失败仍报成功（H6）、无改动写渲染成新增（M31）、导出伪造工具记录（M28）。
- 安全与权限边界上的静默降级：钩子入参改写被忽略（H3）、钩子配置读失败仍放行（H4）、授权/角色静默丢失（H8、H13、M34）、provider 失败被伪装成策略拒绝并诱导升权（M34）、就绪检查说谎（M5、M6）。
- 同一事实维护两份且已分叉：marker 契约（M1）、工具展示清单（M17）、错误码表（M10、M15）、权限派生（M21）、平台/文件系统表（L1、M8、M9）、spill/源真相（M27）。
- 失败被改写成"成功/正常结束/空结果"：job 输出源（H5）、git 探测（M26）、能力目录（M12）、技能目录（M14）、MCP 工具恢复（M13）、远端 FS（H14）、客户端解码（H10）、LSP 重试（M2）。
- 诊断被统一话术吞掉：OAuth（H12）、账户（M22）、goal（M3）、spawn 码表（H15）、工作区 cwd/角色（M16）、settings（M30）。
- 其余：输出清洗与截断（M37、L5）、类型断言（M20）、默认值补齐（L2、L3、L4、L6、L7、L8、M24、M23、M25）。

## 审计局限

- 只做静态阅读，未复现；标注"中"的条目包含推断成分（尤其 M27 的多进程 spill 结论）。
- 未覆盖 `packages/client`、`packages/experimental` 的全部 UI 渲染细节，仅覆盖与工具/执行/平台契约相关的路径。
- 明确排除：网络/连接退避重试、幂等写入、用户输入校验、超时取消，以及注释已声明语义且有可见上报通道的降级（如 `dialogs`、`storage-json` 的 foreign 记录读取）。
