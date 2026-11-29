# Windows 验收（未签名构建）

本清单用于验收 Windows 桌面构建（含四类桌面通知），不做交叉编译：在 Windows x64 机器上构建并安装，逐项记录结果。本文只是文档交付物；编写它的 agent 不产出、不签名任何构建。

[English](windows-acceptance.md) | 中文

## 1. 前置条件

- Windows 10 1809 及以上，或 Windows 11，x64。
- Node.js `^24.22.3 || >=26.13.1`（仓库 `engines` 范围）。
- pnpm `12.21.0`，即仓库 `packageManager` 固定的版本。
- 在仓库根目录执行 `pnpm install`。
- Visual Studio 2022 Build Tools，勾选「使用 C++ 的桌面开发」工作负载（MSVC v143 与 Windows 11 SDK）。`package:win:x64:unsigned` 会用 MSVC 编译 `apps/desktop/native/shared-texture` 下的三个 Node-API addon，因此即使 JavaScript 依赖是预编译的也必须装该工作负载。
- 不需要代码签名；未签名构建可以安装运行，代价是 SmartScreen 警告。也不需要设置 `DSH_DESKTOP_APP_ID`，因为打包默认值来自应用清单（见 §2）。

## 2. 打包

```powershell
pnpm --dir apps/desktop run package:win:x64:unsigned
```

该命令执行 `tsx scripts/package-target.ts win-x64 --unsigned`。首次运行会下载 Electron、NSIS 与 winCodeSign 缓存；之后的运行复用共享缓存，除非把 `DSH_DESKTOP_PACKAGE_CACHE_DIR` 指到别处。

应用标识只有一个来源。发布时可用 `DSH_DESKTOP_APP_ID` 覆盖；变量未设置时，electron-builder 读取 `apps/desktop/package.json` 的 `desktop.appId`（`com.deepseek.harness.desktop`），并把最终值以 `dshDesktopAppId` 写进打包清单。主进程读取该清单值并传给 `app.setAppUserModelId`，因此 toast 身份始终与安装出来的快捷方式一致。

未签名产物输出到 `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/`。该目录里的 NSIS 安装器就是被测对象。

## 3. 安装与 AUMID 核对

- 运行产物目录中的安装器，按当前用户完成安装，并记下安装目录。
- 查询开始菜单条目及其 AppUserModelID：

```powershell
Get-StartApps | Where-Object { $_.Name -like '*DeepSeek*' }
```

AppID 列必须等于 `com.deepseek.harness.desktop`（若构建时设置了 `DSH_DESKTOP_APP_ID`，则为该发布值）。值不一致说明这看起来相同的安装不会归入同一个 toast 分组，也就不会显示通知——请用本仓库重新构建，不要改快捷方式。

如果开始菜单条目不存在，先启动一次已安装的应用生成快捷方式，再重复查询。

## 4. 验收清单

| # | 项目 | 触发步骤 | 预期结果 |
|---:|---|---|---|
| 1 | 回合完成 | 在工作区会话里发一条会执行一次工具调用并结束回合的请求；把窗口放到其他应用后面。 | 出现「回合完成」toast，正文带会话 id。 |
| 2 | 需要审批 | 把审批策略设为询问，再运行一条需要审批的命令。 | 在回答审批之前出现「需要你的输入」toast。 |
| 3 | 需要回答 | 让 agent 调用 `ask_user_question` 并等待回答。 | 问题未答期间出现「需要你的输入」toast。 |
| 4 | 跨会话消息 | 从另一个会话或工作区派发任务，或向被观察会话发送 `workspace_message`。 | 出现「新的工作区消息」toast，带任务与会话 id。 |
| 5 | 失败/异常 | 让回合以错误结束，例如把下一次请求路由到会拒绝它的 provider。 | 出现「任务失败」toast。 |
| 6 | 子代理不发 | 派发一个子代理任务并在父会话保持打开时让它结束。 | 子代理完成不产生 toast；只有父会话回合结束规则生效。 |
| 7 | 点击路由 | 最小化或隐藏窗口后点击 toast。 | 窗口恢复并获得焦点。会话跳转尚未接线，见 §5。 |
| 8 | 聚焦抑制 | 保持主窗口聚焦，再触发一个已开启的事件。 | 窗口聚焦期间不出现 toast。 |
| 9 | 30 秒合并 | 在 30 秒内对同一任务或同一会话触发两个已开启事件。 | 只出现第一条 toast，第二条被抑制。 |
| 10 | 总开关 | 打开 设置 → 通用 → 通知，关闭总开关；触发一次回合结束；重启应用。 | 关闭期间不出现 toast，重启后仍然关闭。 |
| 11 | 四分类开关 | 关闭其中一个分类（回合完成、需要输入、跨会话消息、失败），同时触发该分类和另一个分类。 | 被关闭的分类保持静默，另一个分类照常通知。 |
| 12 | 托盘图标 | 关闭窗口到托盘，点击托盘图标。 | 窗口显示并获得焦点；托盘图标在整个运行期间保持。 |

## 5. 已知限制

- 构建未签名，SmartScreen 会提示「Windows 已保护你的电脑」，需要「更多信息 → 仍要运行」。
- Microsoft Defender 可能拦截未签名安装器的首次启动或网络访问；放行文件后重试。
- 通知设置的界面文案只翻译了英文和中文，其余 6 个客户端 locale 回退为英文。
- 点击 toast 会恢复并聚焦窗口，但渲染端的「跳到对应会话」尚未接线。
- 跨会话通知依赖 `[workspace_message]` 与 `[task-report]` 消息前缀；不带这两个前缀的消息不会被归为该类。
- 编写本文的 agent 没有在真实 Windows 硬件上执行这些项目；本文是验收脚本，通过/不通过的记录属于验收人。
