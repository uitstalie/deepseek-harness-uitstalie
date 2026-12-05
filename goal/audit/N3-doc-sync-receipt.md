# doc-sync 基线红清理 — 回执

基线：`[commit]`（工作树干净，仅未跟踪 `work/`）。
提交：`[commit]`（`docs(sync): clear the documentation-gate baseline`，99 文件，+3145/−399）。
推送：`git push origin cli-desktop` → `[commit]..[commit]`。
ls-remote：`[commit] refs/heads/cli-desktop`，与本地 `HEAD` 一致。
工作树：`git status --porcelain` 为空（`work/` 已加入 `.gitignore`）。

## 一、真实红点全清单（不止来件所列）

基线实测两批：

- `pnpm run test:docs`（quick 聚合，21 关）：13 过 / 8 红。
- 非 quick 文档门禁（20 关）：8 过 / 12 红。

逐条（括号内为根因）：

1. `verify-type-equiv` — `docs/subsystems/core.md` 的 `Agent.role`、`docs/subsystems/tools.md` 的 `ToolDefinition.minRole` 两处粘贴 JSDoc 与源不一致（合并时文档侧被旧文本覆盖）。
2. `verify-translation-pairing` — 基线 4 对陈旧：`packages/api/job-controller`、`packages/api/workspace-files`、`packages/preset/agent-preset-registry`、`packages/session/session-persistence-jsonl`（英文已改、中文未跟、记录未重录）。
3. `verify-persistence-formats` — `docs/persistence-changes/historical-formats/README.{md,zh.md,i18n.yaml}` 陈旧（类型集已变、参考资料未重算）。
4. `verify-repository-references` — 两段：未跟踪 `work/` 被当成维护文件扫描（含大量提交号）；`docs/design/v4/` 6 处设计文档直接写提交号。
5. `verify-package-readme-summaries` — `api/session-controller` Summary 164 词、`uitstalie/personality` 141 词（上限 100）；`uitstalie/tool-writing-lint` 无 `## Summary`。
6. `verify-package-readme-model-experience` — 12 处：`core/agent-loop`、`core/system-prompt` 字段段后多出无主 prose；6 个 uitstalie README 用短句式但未进 `SENTENCE_MODEL_EXPERIENCE` 审计表；`home-backup`/`store-atom`/`system-environment` 缺 `## Model Experience`；`tool-writing-lint` 的 `## Model Experience` 不是末位 H2。
7. `doc-standard.spec.ts` — `tool-writing-lint` 缺 frontmatter / Summary / ToC / Dev Note 骨架。
8. `verify-package-readme-limitations` — `tool-writing-lint` 用 `## Known Limitations`（非规范标题）。
9. `verify-cordis-catalog` — 三层：
   - 3 个签名类型未分类（`TurnStoppingDecision`、`CatalogOrigin`、`ModelsDevCatalog`）；
   - 补类型后又暴露 5 处既有 JSDoc 缺参（`ctx.sessions.list` 缺 `@returns`；`ctx.tools.schemas`/`resolve` 缺 `@param`/`@returns`）；
   - 再往后暴露 40 处未分类类型（分支包与 `AgentRole`/`PresetRole`/`FsRemoveOptions`/`FsWritableRootsProvider`/`PreparedProfile` 等），以及 11 处分区缺口（9 个服务无 `SERVICE_PAGE`、`models-dev/*` 无 `EVENT_SCOPE_PAGE`、`workspaceGroups` 声明了但投影不可见无豁免）。
10. `verify-doc-graphs` — 被 9 的生成器抛错连带阻断。
11. `verify-cordis-inspect-catalog` — `packages/extensions/cordis-client-runner/src/client/api-catalog.ts` 漂移（871 行级）。
12. `verify-export-jsdoc` — 12 处：`reportSkippedBundles` 无 JSDoc；`patchRowIds`/`droppedPatchRows` 缺参；`TurnStoppingDecision` 的 JSDoc 与 `}` 同行导致不可见；`SessionStore.list`、`ToolsService.schemas`/`resolve` 缺参。
13. `verify-tool-catalog` — `docs/tool-catalog.md` 陈旧（`workspace_sessions` 的 `stop` 描述已改）。
14. `verify-config-catalog` — `docs/config-catalog.{md,zh.md}` 陈旧。
15. `verify-plugin-packages` — `packages/preset/agent-preset/skills/dsh-doc/references/packages.md` 陈旧。
16. `verify-persistence-catalog` — `docs/persistence-catalog.{md,zh.md,i18n.yaml}` 与 `docs/persistence-schema.json` 陈旧。
17. `verify-persistence-changes` — 5 条分叉谱系（`event:system/message`、`agent/inbox/spliced`、`developer/message`、`session/title-llm-request`、`user/message`），修好后还暴露 4 个根未确认的合并态变更。
18. `verify-package-paths` — 4 处失效路径（`packages/tool-present`、`packages/session/session-query`、2× `packages/extensions/tool-cordis/src/api-catalog.ts`）。
19. `verify-tsconfig-paths` — `tsconfig.base.json` 陈旧。
20. `verify-client-catalog` — `packages/client/ui-workspace/src/client/index.ts:441` 声明了 `sidebar.workspaces.row.action` 子槽，但没有任何 `SlotMap` 合并给它定型。

另测过且绿：`verify-doc-refs`、`verify-subsystem-pages`、`verify-preset-faces`、`verify-persistence-releases`、`verify-session-format-catalog`、`verify-config-source-ownership`、`verify-workflow-guest`、`verify-mermaid`、`verify-cli-help`、`verify-md-wrap`、`verify-md-links`、`verify-doc-budgets`。

## 二、逐项修法

| 红点 | 修法 |
| --- | --- |
| 1 | 文档粘贴块回到源文本；`minRole` 的源 JSDoc 同时补全为“最低可见/可调角色，缺省即所有角色”，两侧一致。 |
| 2 | 四个 README 的中文侧逐段补齐后 `--write` 重录（不硬录）。 |
| 3 | `pnpm run verify-persistence-formats --write` 按当前类型集重算参考资料。 |
| 4 | `.gitignore` 增加 `work/`（本机草稿目录不属于仓库，闸门仍扫描全部跟踪文件）；`docs/design/v4/` 6 处提交号改成描述性引用（日期 / “见 git 历史”）。 |
| 5 | `session-controller` 的 `session.describe` 段落移入「Use this package」（Summary 回到 100 词内）；`personality` Summary 压缩到 ~85 词；`tool-writing-lint` 补骨架。 |
| 6 | `agent-loop`/`system-prompt` 的多余 prose 并入字段段；`system-prompt` 的第二个 prompt 片段改为独立 H5+`markdown` 块；6 个短句式 README 写进 `SENTENCE_MODEL_EXPERIENCE`（具名 + 理由）；3 个缺节 README 补短句式 Model Experience（`home-backup` 同时把末尾的 `## Home inventory` 移到限制节之前，`store-atom` 的 `## Dev Note` 降为 `###`）。 |
| 7 | `tool-writing-lint` 按 package-reference 模板重写（frontmatter/Summary/ToC/Model Experience/限制/Dev Note）。 |
| 8 | 同上：标题改为 `## Known Limitations and Deferred Work`。 |
| 9 | 分类补齐：`LINK_MAP` 增补 5 个 harness 类型、`TYPE_LINK_EXEMPTIONS` 增补 22 个分支自有类型（具名、指向所属 README）；`SERVICE_PAGE` 增补 9 个服务、`EVENT_SCOPE_PAGE` 增补 `models-dev`、`SERVICE_WALK_EXEMPTIONS` 增补客户端 `workspaceGroups`；新增子系统页承载分支能力服务（下方说明）；JSDoc 缺参补齐。 |
| 10 | 随 9 一并恢复。 |
| 11 | `pnpm run gen-cordis-inspect-catalog` 重生成。 |
| 12 | 补 JSDoc/`@param`/`@returns`；把与 `}` 同行的注释移到独立行。 |
| 13–16、19 | 各自生成器重生成（清单见第三节）。 |
| 17 | 按记录提交时间把 5 条分叉重新拉成单链（`previous` 改指，`after`/快照不动）；再用 `persistence-changes --record 2026-12-03-branch-source-variants --decision same-version` 承认合并态（`agent/tool-pair-drop` 新事件 + `memory`/`persona-state`/`director-note` 三种消息来源），中英双语 prose 一并落地。 |
| 18 | 路径改到现址：`packages/deliverables/tool-present`、`packages/session-query/session-query`、`packages/extensions/cordis-host-runner/src/api-catalog.ts`。 |
| 20 | 在 `ui-workspace` 的 `SlotMap` 合并里补 `sidebar.workspaces.row.action` 与 `WorkspaceRowOwnerProps`（仅类型，见「待决」）。 |

### 新增文档（分支能力的唯一归属）

`docs/subsystems/branch-capabilities.md` + `.zh.md` + `.i18n.yaml`：`uitstalie` 分支自有的六个服务（`ctx.agentContextSources`、`ctx.agentInstructionsApi`、`ctx.dafeiyu`、`ctx.dafeiyuRemote`、`ctx.dshStore`、`ctx.modelsDev`、`ctx.systemEnvironment`、`ctx.workspaceTasks`）与 `models-dev/updated` 事件此前没有可落页的归属。生成器规则要求「每个被投影的服务对应恰好一个子系统页」，因此为该层新建一页，逐节指向各包 README，而不是把产品服务塞进无关的 harness 页。同时更新 `docs/subsystems/README.md`（两侧表格）与 `website/docs.ts` 导航。`toolPolicy` 归 `sandbox.md`（该页本就以「Sandbox and soft tool policy」为题）。

### 合并丢失的恢复（非新增功能）

- `scripts/gen-cordis-catalog.ts` 的产品分类映射在 `[commit]`/`[commit]` 曾存在，被后续 upstream 合并覆盖；本次按现状重建（类型走 `TYPE_LINK_EXEMPTIONS` 指向 README，与仓库既有惯例一致）。
- `ui-workspace` 的 `sidebar.workspaces.row.action` 曾在 `[commit]` 完整实现（SlotMap 类型 + Rows 渲染 + WorkspaceBrowser 传参），合并后整段丢失，只剩 `index.ts` 的子槽声明与 `ui-tool-dsh-store` 的占用。本次只恢复**类型声明**让闸门通过，渲染路径未恢复（见「待决」）。

## 三、生成器重生成的文件清单

- cordis catalog：`docs/subsystems/{core,session,session-projection,subagent,token-meter,tools}.md` 及对应 `.zh.md`、`docs/subsystems/branch-capabilities.{md,zh.md}`、`packages/extensions/cordis-host-runner/src/api-catalog.ts`
- doc graphs：`docs/event-producer-consumer.{md,zh.md}`、`docs/capability-seams.md`、`apps/cli/composition.md`
- Cordis inspect catalog：`packages/extensions/cordis-client-runner/src/client/api-catalog.ts`
- tool catalog：`docs/tool-catalog.md`
- config catalog：`docs/config-catalog.{md,zh.md}`
- plugin packages：`packages/preset/agent-preset/skills/dsh-doc/references/packages.md`
- persistence catalog：`docs/persistence-catalog.{md,zh.md,i18n.yaml}`、`docs/persistence-schema.json`、`docs/persistence-changes/2026-12-03-branch-source-variants.{md,zh.md,i18n.yaml,schema.json}`
- tsconfig paths：`tsconfig.base.json`
- client slot catalog：`packages/extensions/cordis-client-runner/src/client/slot-catalog.ts`
- persistence formats（`--write`）：`docs/persistence-changes/historical-formats/README.{md,zh.md,i18n.yaml}`

生成器之外由人写的：`docs/subsystems/branch-capabilities.*`（新增）、`docs/subsystems/README.{md,zh.md}` 表格行、`website/docs.ts` 导航、`scripts/gen-cordis-catalog.ts` 与 `scripts/verify-package-readme-model-experience.ts` 的清单条目、`docs/capability-seams.zh.md` 的表格与流程图补齐、`packages/uitstalie/models-dev/src/api.ts` 的公共 JSDoc 英译（其内容会被生成器渲染进英文页）。

## 四、门禁前后对比

| 门禁集合 | 前 | 后 |
| --- | --- | --- |
| `pnpm run test:docs`（21 关） | 13 过 / 8 红 | 21 过 / 0 红 |
| 非 quick 文档门禁（20 关） | 8 过 / 12 红 | 20 过 / 0 红 |
| `pnpm run doc-typecheck`（首测即在修复后） | 未测 | 绿（135 个代码块编译，0 错） |
| `pnpm run docs:build`（含 `verify-doc-site-fragments`） | 未测 | 绿（5974 个内部片段解析、213 份 raw Markdown） |
| `pnpm run typecheck` | 基线绿 | 绿（5/5 关，pre-push 钩子复跑也绿） |

逐关复核（提交后重跑）：`verify-cordis-catalog` 143 项产物最新、`verify-persistence-changes` 70 根/41 记录一致、`verify-translation-pairing` 1552 对全部一致、`verify-repository-references` 无违规。

## 五、待决（需你定，未擅自改产品行为）

1. **`sidebar.workspaces.row.action` 的渲染路径仍缺失。** `ui-workspace` 声明了该 list 席位、`ui-tool-dsh-store` 也往里注册（其 README 明确写了“工作区行会在新建会话按钮后渲染它”），但 `Rows.tsx` 与 `WorkspaceBrowser.tsx` 的渲染/传参在合并中丢失，导致占用方是死代码。恢复渲染会改变 `cordis.patch.uitstalie.yml` 下 Web 侧栏的可见输出（需要 `DSH_SNAPSHOT=refresh` 一类的快照更新），超出「不改产品行为」的授权，故只补类型、保留闸门通过，并把缺陷写在这里。**建议**：单独一提交恢复 `Rows`/`WorkspaceBrowser` 的 `renderSlot` 与 props，并刷新受影响的前端快照。
2. **`models-dev` 的公共 JSDoc 已英译**（被生成器渲染进英文子系统页）；包内其余中文注释未动。若希望整包 JSDoc 统一英文，需另开一次翻译提交。
