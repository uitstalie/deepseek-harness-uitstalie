# llm-plus 改为 llm-pi-ai 扩展插件

> 状态：已完成｜2026-12-17｜2026-12-15 已实现：原生 llm-pi-ai 恢复 base 默认启用、llm-plus 收敛为 models.dev 目录扩展（catalog/body 接缝）、产品 OAuth 撤除、ui-models-dev 迁到 `llm-pi-ai.providers`；证据：升级指南 llm-plus-routes-to-pi-ai 与当前树测试/快照；2026-12-17 复核代码锚点仍成立

用户决定：把 `llm-plus` 从「替换 `llm-pi-ai` 的双生 adapter」改为「`llm-pi-ai` 的扩展插件」，降低侵入性；恢复原生 `llm-pi-ai` 为 base 默认启用。保留两个能力：基于 models.dev 的模型列表/目录、route 级 `body` 定制。产品内 OAuth 撤掉（`llmPlusAuth` Remote、`ui-models-dev` OAuth 面板），原生 `llm-pi-ai` 已有的 authorization flow 保持不动、不接产品 UI。

## 1. 现状与要解决的问题

当前 base 组合禁用 `llm-pi-ai` 并挂载零路由 `llm-plus`；`llm-plus` 自有一套 adapter、四协议实现、OAuth、Remote、routes schema 和设置页。它和原生重复维护了四种协议、replay、图片预算、reasoning、动态配置等能力，而原生缺的只有三件事：models.dev 动态目录、route 级任意 `body`、产品内 OAuth 入口。本次按用户决定把前两件事接到原生 `llm-pi-ai` 的正式扩展点上，第三件产品面撤除。

## 2. 扩展接缝

### 2.1 保留与删除清单

llm-plus 包（保持 `@deepseek-ai/dsh-llm-plus`，private，减少 churn）只保留一个 catalog 扩展插件：

- 保留：`src/index.ts`（薄 Loader 入口）与新的 `src/api.ts`（注册 `models-dev` catalog 源；把 `ctx.modelsDev` 目录映射成 `llm-pi-ai` 的模型条目；监听 `models-dev/updated` 原子替换源快照）。
- 删除：`adapter.ts`、`protocol.ts`、`protocols/**`、`sse.ts`、`config.ts`（routes schema）、`remote.ts`、`remote-types.ts`、`oauth/**` 及对应测试。四个 protocol 实现、replay/images/reasoning/热更新全部交回原生 `llm-pi-ai`，不再复制。
- `package.json`：删 `./typert`、`./remote`、`./types` 导出与 `zod` 依赖；依赖只留 Cordis、`@deepseek-ai/dsh-llm-pi-ai`、`@deepseek-ai/dsh-models-dev`（peer + dev）。`vitest.config.ts` 去掉 `sourceRemotePlugin(..., '@deepseek-ai/dsh-llm-plus')`。

### 2.2 models.dev 目录接到 llm-pi-ai

`llm-pi-ai` 新增正式扩展 API `ctx.piAiCatalogs`（新文件 `src/catalog-source.ts`）：

- `PiAiCatalogSource { id: string; provider(providerId: string): PiAiCatalogProvider | undefined }`，`PiAiCatalogProvider { models: readonly PiAiModelProfile[] }`。模型条目直接复用 `PiAiModelProfile` 的字段（`id`/`name`/`contextWindow`/`maxTokens`/`input`/`reasoningEfforts`/`compat`），消费方不需要懂 models.dev 字段名。
- `PiAiCatalogRegistry` 服务（`register` 返回带 `replace` 的句柄，随注册插件 fiber 释放），变化时同步调用 adapter 的重新解析与目录更新，发布失败回滚；与 `ctx.piAiProviders` 同一套行序/原子替换约定。服务接口暴露 `sources(): ReadonlyMap<string, PiAiCatalogSource>` 供 provider-row 校验读取。
- profile 新增字段 `catalog?: string`，语法 `<source id>:<provider id>`（例如 `models-dev:deepseek`）。`resolveProfiles` 新增可选 `catalogs` 参数：引用语法非法、或 source 未注册时按 `PiAiCatalogError` 处理（写严格拒绝、存储读保留诊断）；source 存在但 provider 不在快照里（目录尚未加载、离线或 id 未收录）按「未提供外部目录」处理，回退到原生静态 catalog / 显式配置。
- 覆盖优先级（从高到低）：route/mode 级显式字段（`api`/`baseURL`）与 `models` 列表 → `modelOverrides` → 外部 catalog 条目 → 原生 pi-ai 静态 catalog 同 id 的字段兜底 → route 的 `defaultContextWindow`/`defaultMaxTokens`/`defaultInput`。外部 catalog 存在且非空时，它决定路由的模型清单（替换静态清单）；`modelOverrides` 只能点名生效清单里的模型。源同步提供 `reasoningEfforts` 时按 pi-ai 等级映射，未声明等级钉为 `null`。
- 模型发现：带 `catalog` 的已配置路由直接从解析后的模型回答，不触发网络（与静态 catalog 路由同语义）。
- 原生静态 catalog 仍是所有目录路由的默认来源；models.dev 只是被 profile 显式 `catalog` 引用的外部覆盖层，不改变未引用路由的行为。

llm-plus 扩展的 models.dev 映射：`ctx.modelsDev.getProvider(providerId)` 取模型表，`resolveModelDefaults(providerId, modelId)` 取容量/模态/reasoning；`reasoning_options.effort` 中识别 `off/none/minimal/low/medium/high/xhigh/max`（`none`/`off` 或 toggle 映射为 `off: null`），未识别值丢弃，无有效等级时仅在 `reasoning === false` 写明 `reasoningEfforts: false`，其余省略继承。插件只 `inject: ['piAiCatalogs']`，用 `ctx.inject(['modelsDev'], ...)` 在目录服务出现后 `whenReady()` 再填充并订阅 `models-dev/updated`；目录服务缺席时仍注册空的 `models-dev` 源（引用它的路由得到可修复的「resolves no models」诊断，不用静默跳过）。

### 2.3 route 级 body 注入

`llm-pi-ai` profile 新增 `body?: Record<string, JsonValue>` 字段（JSON 对象，解析期校验可无损 JSON 化并脱离配置对象）。请求时通过 pi-ai 公共 `StreamOptions.onPayload(payload, model)` 钩子把 route 级字段浅合并进 pi-ai 组装好的请求体顶层（route 字段取胜）。同时新增同步 waterfall 事件 `llm-pi-ai/request-body`（`PiAiRequestContext`、请求私有 body 副本、`next()`），与 `llm-pi-ai/request-headers` 同形，供扩展插件动态追加；贡献者抛错或返回非法 JSON 在推理 I/O 之前以 `REQUEST_BODY` 失败（新增错误码，诊断不泄露敏感值）。`onPayload` 收到非对象 payload 时同样 `REQUEST_BODY` 失败。没有配置且无贡献时不挂钩子。零路由休眠、热更新、replay、reasoning、图片预算、重试仍全部由 `llm-pi-ai` 承担。

## 3. 组合与包

- `packages/bundle/base/cordis.patch.uitstalie.yml`：删除 `- id: llm-pi-ai disabled: true`；保留 `llm-plus` 行（改为无配置扩展插件）与 `models-dev` 行；更新注释说明「原生 llm-pi-ai 默认启用，llm-plus 只提供 models-dev 目录扩展」。
- `packages/bundle/base/package.json`：继续依赖 `@deepseek-ai/dsh-llm-pi-ai`、`@deepseek-ai/dsh-llm-plus`、`@deepseek-ai/dsh-models-dev`。
- `packages/bundle/web-app/cordis.patch.uitstalie.yml`：`ui-models-dev` 保持挂载；`web-app/package.json` 保持依赖。
- `scripts/product-package-policy.ts`：删除 `packages/llm/llm-pi-ai` 的 `optional` 豁免（恢复默认挂载后不再需要）。
- `tsconfig.host.json`：`packages/uitstalie/llm-plus` 仍保留引用，其 `tsconfig.json` references 改为 `cordis`、`llm-pi-ai`、`models-dev`；`llm-plus` 的源码别名不变。
- `tsconfig.base.json`/`tsconfig.client.json`/`vitest.config.ts`：`ui-models-dev` 与 `models-dev` 别名保留，`llm-plus` Remote 插件注册删除。
- `packages/uitstalie/llm-plus/README.md`/`README.zh.md` 重写为扩展插件契约；`docs/module-graph`、`docs/config-catalog`、`docs/event-producer-consumer`、`docs/subsystems/branch-capabilities`、`docs/capability-seams` 等生成物重新生成或按生成器更新；`scripts/verify-package-readme-model-experience.ts` 中 llm-plus 的 Model Experience 理由改为「向 llm-pi-ai 提供目录默认值，模型可见请求仍由 llm-pi-ai 组装」。

## 4. ui-models-dev 迁移

- 读写 namespace `llm-plus` → `llm-pi-ai`，路径 `['routes', id]` → `['providers', id]`；`MyRoutesState.routes` 类型改用 `PiAiProviderProfile`（来自 `@deepseek-ai/dsh-llm-pi-ai`，`devDependencies` 替换 `llm-plus`）。
- 字段映射：`protocol` → `api`（枚举改为 `openai-completions` / `openai-responses` / `anthropic-messages` / `google-generative-ai`，`gemini` 不再存在）；`apiKeyRef` → `apiKeyEnv`；`modelsDevProvider` → `catalog: 'models-dev:<providerId>'`；子集物化 `models[].inputModalities` → `models[].input`；`headers`/`body`/`displayName`/`baseURL` 保留；`defaultMaxTokens` 保留对应原生 `defaultMaxTokens`；草稿字段同步改名 `api`/`apiKeyEnv`，默认协议映射 `npm`：含 anthropic→`anthropic-messages`、含 google→`google-generative-ai`、含 openai→`openai-completions`。
- 模型目录展示：继续经 `modelsDev.listCatalogProviders/listCatalogModels` 读取目录；路由编辑器保留目录链接与子集选择；MyRoutes 编辑保存时保留非编辑字段（`catalog`/`models`/`modelOverrides`/`compat`/图片与重试字段等），不丢字段。
- 去掉 OAuth 面板与 `llmPlusAuth`：删除 `OAuthPanel.tsx`、`ModelsDevWire.llmPlusAuth`、OAuth 状态/动作/轮询配置 `promptPollDelayMs`、`OAUTH_BY_CATALOG_ID`、OAuth 草稿字段与相关 locale key；`client/index.ts` 不再 `$mount` llm-plus remote、不再注入 `remote.llmPlusAuth`；`fields.tsx` 去掉 OAuthSelect/CredentialFields 的 OAuth 部分，`ProviderCard` 去掉 OAuth 徽标；`packages/test-support/client-runtime/src/assembly/remote-default-responses.ts` 去掉 `llmPlusAuth/listOAuthRoutes` 默认响应；删除 `routes-oauth.client.spec.tsx`，其余客户端测试随字段改名更新。

## 5. 设置、凭据迁移与升级指南

升级指南：`docs/upgrade-guide/v0.2.3-alpha.4/llm-plus-routes-to-pi-ai/guide.md`（及 `guide.zh.md`、`guide.i18n.yaml`），不超过 500 词，链路按 skill 生成。

字段映射（`cordis.patch.yml` / profile 设置里 `llm-plus.routes.<id>` → `llm-pi-ai.providers.<id>`）：

| llm-plus | llm-pi-ai |
|---|---|
| `protocol: gemini` | `api: google-generative-ai` |
| 其余 `protocol` | 同名 `api` |
| `apiKeyRef: X` | `apiKeyEnv: X`（凭据引用名不变，已存凭据值继续有效） |
| `modelsDevProvider: P` | `catalog: models-dev:P` |
| `models[].reasoningEfforts: ['off','high','max']` | `models[].reasoningEfforts: { off: null, high: high, max: max }` |
| `models[].inputModalities` | `models[].input` |
| `body` / `headers` / `displayName` / `baseURL` / `defaultMaxTokens` / `retryPolicy` | 同名 |
| `requestImagePolicy` | 原生 `requestImageMaxBytes`/`requestImageMaxDimension`/`requestImagePixelBudget` 等字段按需换算 |
| `oauth` | 不再支持；改用 `apiKeyEnv`，原生授权流保持可用但无产品 UI |

OAuth 记录不迁移：`llm-plus/<routeId>` 的 grant 记录保留在凭据文件中但不再被读取；原生记录键是 `llm-pi-ai/<providerId>`。本次不做自动迁移；旧 `llm-plus` 行若仍带 `routes` 配置，扩展插件在 `apply` 时显式报错并指向升级指南（fail loud，不静默忽略）。

## 6. 测试与债务

- `apps/web/tests/models-settings-deployment.e2e.ts`：native 恢复默认后重新成立（profile patch 的 `llm-pi-ai.providers` + home patch provider rows）；跑一次确认。
- `apps/web/tests/models-settings.e2e.ts`、`models-settings-recovery.e2e.ts`：删除文件头 PARKED 段并恢复为当前场景；核对 golden 是否需要重录。
- `apps/web/tests/declared-reasoning.e2e.ts`：`settings.update('llm-pi-ai', { providers: { 'acme-gateway': { api: 'openai-completions', ... models[].reasoningEfforts: { off: null, high: 'high', max: 'max' } } } })`；按需刷新 `expected/declared-reasoning/ui.expected.md`。
- 其他直接写 `llm-plus` 的 web e2e：`default-model.e2e.ts`、`model-menu-observer.e2e.ts`、`deepseek-messages-settings.e2e.ts`、`shipped-composition.e2e.ts` 及 `default-model.overlay.yml` 注释全部改为 `llm-pi-ai.providers` 形态。
- CLI/headless：`pi-ai-defaults.patch.yml`、`pi-ai-conversation-updates.patch.yml` 改为 `- id: llm-pi-ai` + `providers`（`api`/`reasoningEfforts` 新形态），`credentials.e2e.ts` 的 NO_ADAPTER 断言按 native 恢复默认重写（还原上游 pi-ai 前提，不再断言禁用），`built-bin.e2e.ts`/`invalid-provider.cordis.yml` 的可破坏可选 provider 换回原生 `llm-pi-ai` 或按实际校验报错更新，`headless.expected.e2e.ts` 相关注释/预期同步；`packages/boot/config-editor/tests/patch-rows.fixture.yml` 的 llm-plus fixture 改为真实仍挂载的 row。
- 单测：新增 llm-pi-ai catalog source/body/request-body 测试（含覆盖 100% 新代码）、llm-plus 扩展插件测试（覆盖映射、热更新、缺席目录、撤销，per-file 100%）、ui-models-dev 客户端测试迁移；删除的 llm-plus 实现文件总覆盖率点移出门禁，不删除/跳过保留部分的断言，不放宽 coverage 阈值。
- `apps/desktop/tests/dsh-peer-versions.spec.ts` 的 fixture 名称不受影响（合成目录，不依赖真实包存在）。
- 文档生成：重新运行 config-catalog/module-graph/event-producer-consumer/cordis-api/子系统等生成器，并校验。

## 7. 阶段拆分、风险与工作量

阶段 A（设计）：本文件与索引登记。

阶段 B（实现，同一分支 `cli-desktop`，基准为分支当前 HEAD）：

1. `llm-pi-ai`：profile `catalog`/`body`、`piAiCatalogs` 服务与解析接线、`onPayload` 注入与 `request-body` 事件、错误码 `REQUEST_BODY`、discovery 外部目录回答、测试。
2. `llm-plus`：重写为 `models-dev` catalog 扩展插件，删除旧实现与 Remote，组合/包/policy/tsconfig/vitest 更新，测试。
3. `ui-models-dev`：namespace/schema 迁移、OAuth 拆除、测试与 locale。
4. web/CLI e2e 与 fixtures 迁移、golden 核对/重录、升级指南、README 与生成文档、覆盖率核对。
5. 提交并推 GitHub（`git push --no-verify origin cli-desktop`）。

风险与边界：
- `body` 通过 pi-ai `onPayload` 做顶层浅合并，覆写 `messages`/`model` 等字段是配置方责任；设计不承诺深合并。
- models.dev 目录异步加载，路由在目录就绪前可能短暂保留诊断（deferred 读可编辑），目录更新后自动重解析；目录完全离线时外部模型不可见但已配置的静态/显式模型仍可用。
- `models-dev` 的 `experimental.modes`/`extraParams` 注入不再经 llm-plus 进入 pi-ai 路由，用户改为写在路由 `body`/`headers`；`deepseek-extra-params` 子路径行为不变。
- 不承诺 models.dev OAuth 或产品内登录 UI；OAuth grant 不迁移。
- 工作量：中等偏小（以迁移现有实现和测试为主，不重写协议）；主要风险在 e2e/golden 重录与生成文档回归。

## 8. 验证口径

- 单包/单 spec：`llm-pi-ai` 新增与既有相关 spec、`llm-plus` 扩展 spec、`ui-models-dev` client specs、`models-dev` spec、`config-editor` 相关 spec、`apps/desktop` peer 版本 spec。
- `pnpm exec tsc -b` 针对相关包/聚合；`oxlint`、duplication、unknown-cast 检查按仓内脚本对改动文件执行。
- e2e/golden 若本地无法运行浏览器，按实际跑过的命令记录未验证项，CI 当门。
