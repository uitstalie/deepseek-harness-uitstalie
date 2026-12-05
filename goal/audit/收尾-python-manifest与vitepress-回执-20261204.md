# 收尾：Python manifest 入包 + VitePress 花括号渲染 回执

- 基线：`[commit]`（工作树干净）。
- 收尾：`[commit]`，推送 `[commit]..[commit]` → `origin/cli-desktop`。
- `ls-remote`：`[commit] refs/heads/cli-desktop`，与本地 HEAD 一致。
- 串行、显式 `git add`、未新建 worktree、未 rebase。

## 一、两条状态

| # | 项 | 状态 | commit |
|---|---|---|---|
| 54 | python manifest 入包 | 完成 | `[commit]` |
| 55 | vitepress `{{ }}` 渲染 | 完成 | `[commit]` |

## 二、#54 根因与改动

根因：平台支持事实分散三处 —— `python/sdk-runtime/platforms.json`、`hatch_build.py` 的 machine 归一、`_PLATFORM_TAGS`/`_ARCH_TAGS`。只往 manifest 加平台时，`bundled_runtime_path()` 仍会拼出 tag 并报“missing executable”，把「未发布该平台」误报成「包残缺」；`amd64`/`aarch64` 的归一也可能与 hatch 侧不一致。

改动（`[commit]`）：
- `platforms.json` 移入 `python/sdk-runtime/src/deepseek_harness_runtime/`，每个 target 新增 `host: {platform, machines}`；新增 `_manifest.py`（`load_platforms`、`platform`、`host_platform`）作为唯一读取/校验/匹配入口。
- `__init__.py`：删除两张手写映射；宿主不匹配抛 `UnsupportedPlatformError`（`FileNotFoundError` 子类），缺可执行文件/伴随文件仍是 `FileNotFoundError`；可执行文件名取自 manifest。
- `hatch_build.py`：从包内 `_manifest.py` 取 target（含 `DSH_RUNTIME_PLATFORM_TAG`），macOS 判定改用 `entry.system`。
- `scripts/build-python-release.py`：路径更新并复用同一 loader；`verify_wheel` 现在要求 wheel 内含 `deepseek_harness_runtime/platforms.json`、且该 manifest 与仓库一致；runtime 的“实际载荷目录清单 == wheel 内 manifest 声明的可执行清单”；SDK wheel 必须含 `src/deepseek_harness` 下每个 `.py`。缺项 → 构建期 `RuntimeError`（不会再发出残缺包）。
- 连带消费者：`scripts/check-macos-deployment-target.py`、`scripts/verify-runtime-closure.ts` 及其 spec、`scripts/primary-runtime/prepare.spec.ts`。

## 三、#54 本机验证输出

工具链：本机无 `uv`，临时 venv（`D:\dqc\tmp-dsh-py-venv`，已删）内 `pip install uv`，未改全局；Python 3.14.3。

构建（真实 release 脚本 + uv build，runtime 用临时假载荷）：
```
python scripts/build-python-release.py --package sdk --output-dir <dist>
  → deepseek_harness_sdk-0.2.3a4-py3-none-any.whl
python scripts/build-python-release.py --package runtime --platform win-x64 \
  --runtime-exe <fake>/deepseek-harness-sdk-runtime-win-x64.exe --output-dir <dist>
  → deepseek_harness_runtime_bin-0.2.3a4-py3-none-win_amd64.whl
```

解包清单（节选）：
```
runtime wheel:
  deepseek_harness_runtime/__init__.py
  deepseek_harness_runtime/_manifest.py
  deepseek_harness_runtime/_resources.py
  deepseek_harness_runtime/deepseek-harness-runtime.json
  deepseek_harness_runtime/platforms.json
  deepseek_harness_runtime/runtime/deepseek-harness-sdk-runtime-win-x64.exe
  deepseek_harness_runtime/runtime/deepseek-harness-sdk-runtime-win-x64-rg.exe
  deepseek_harness_runtime/runtime/win-x64/downloads.json
sdk wheel:
  deepseek_harness/{__init__,api,client,errors,models,office}.py
```

干净 venv（`D:\dqc\tmp-dsh-wheel-venv`，只装 pydantic + 两个 `--no-deps` wheel）导入冒烟：
```
sdk     ...\site-packages\deepseek_harness\__init__.py
runtime ...\site-packages\deepseek_harness_runtime\__init__.py
package-dir-ok True
tag win-x64
launch ('...\deepseek_harness_runtime\runtime\deepseek-harness-sdk-runtime-win-x64.exe',)
office-api True
```

pytest（PYTHONPATH 指到两个 `src/`）：
- `test_release_version.py`：22 passed。
- 两文件合并：56 passed / 1 skipped / 42 deselected（deselect 的是必须 POSIX 执行位的用例与显式下载用例）。

## 四、#55 根因与改动

根因：VitePress 把每页当 Vue 模板编译，正文/行内代码里的 `{{ … }}` 会被当插值求值成空串；旧实现（`escapeVueInterpolation`）在渲染后把整段 HTML 的 `{{`/`}}` 改写成 HTML 实体，全站字符串改写且没有任何断言保证「发布字面量必须到达页面」。

改动（`[commit]`）：
- `website/.vitepress/config.ts`：删除全局实体改写，文本与行内代码片段改用 `v-pre` 包裹（代码块本就由 VitePress `v-pre` 处理）。
- 新增 `website/vue-braces.ts`：从投影 Markdown 中抽取栅栏外（并排除链接目标/引用定义）的 `{{ … }}` 字面量，站点构建 `buildEnd` 逐路由断言其必须出现在产物 HTML；缺失即构建失败并点名 route 与字面量。
- 新增 `website/tests/vue-braces.spec.ts`（5 tests）：抽取边界、保留页通过、被求值成空串必须失败、路由级检查。

站点断言证据（`pnpm --filter @deepseek-ai/website build`，38.95s，构建即含上述断言）：
```
html files with literal braces: 6
  en\reference\config-catalog.html -> {{…}}, {{name}}, {{variable}}
  en\reference\cookbook\contributing-system-messages.html -> {{name}}
  en\reference\subsystems\system-prompt.html -> {{variable}}
  reference\config-catalog.html -> {{…}}, {{name}}, {{variable}}
  reference\cookbook\contributing-system-messages.html -> {{name}}
  reference\subsystems\system-prompt.html -> {{variable}}
escaped-entity files: 0
```
另用临时探针（已还原）验证正文/行内代码/链接文字/行内 HTML 四种 `{{ }}` 均原样进入 HTML。

## 五、门禁

- `pnpm run typecheck`：5 passed / 0 failed。
- `pnpm run lint`：0 warnings / 0 errors（8,561 files，134 rules）。
- `pnpm run doc-sync`：44 passed / 0 failed（含 translation pairing；`python/sdk-runtime/README.i18n.yaml` 已 `--write` 重录）。
- push 前 pre-push typecheck 通过；push 后 `ls-remote` 与 HEAD 一致。

## 六、遗留 / 说明

1. 本机 Windows 无法验证 POSIX 执行位（`chmod 0o755` 后 `st_mode & S_IXUSR` 仍为 0），因此 Python 全量套件里有 5 例 `_resources` 执行位用例在本机失败；这是平台事实，不是本轮改动。`test_release_version.py` 与本轮相关的解析用例均绿。
2. 本机跑全量 Python 套件的 `*_runtime.py` 用例会以 `OSError WinError 193` 失败：这些用例走 built-CLI 载体，`Popen` 直接执行 `apps/cli/lib/bin.js`，Windows 无 shebang 执行；与本轮无关。
3. 既存基线失败（与本轮无关）：`scripts/primary-runtime/prepare.spec.ts` 断言 `packageManager`（`pnpm@12.21.0+sha512…`）与 `devDependencies.pnpm`（11.28.5）一致，HEAD 处即不一致。
4. runtime wheel 本机用假载荷验证打包清单与导入链路；真实可执行文件需在对应原生平台构建，未在本机验证 macOS/arm64 执行位与 spawn helper。
5. 临时 venv、假载荷、构建产物均已删除，未改全局 Python 环境。
