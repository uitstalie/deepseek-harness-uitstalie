---
kind: upgrade-guide
description: "子进程终端环境新增带类型的 `foreground` 能力，只有提供方能报告前台进程组时，终端就绪才声明已到提示符。"
---

# 子进程终端环境声明前台能力

[English](guide.md) | 中文

## 变更

`SubprocessTerminalEnvironment` 现在必须带 `foreground`：`SubprocessTerminalForegroundCapability`，取值为 `{ available: true }` 或 `{ available: false; reason }`。回答 `available: true` 的提供方，其 `inspectForeground()` 返回当前占用终端的进程组；回答 `available: false` 的提供方不返回进程组，因为该平台只能指出 shell。

Windows ConPTY 把 shell 报告为前台进程组，于是侧边栏终端把「shell 还活着」当成「shell 已到提示符」，在 shell 执行输入之前就把发送结算为已读。`inspectForeground()` 不再在 Windows 上臆造进程组。终端控制器把该能力发布为每个浏览器终端与 Agent 终端句柄上的 `foregroundCapability`，侧边栏把就绪判为 `ready`、`not-ready`、`unknown`：只有 `ready` 才把发送结算为 `stdin_read`，`unknown` 退化为等待输出静默。

受影响：自定义 `terminalEnvironment()` 提供方（字段必填，缺省的实现无法通过类型检查）与读取终端就绪状态的消费方；Windows 与 SSH 连接 Windows 的终端行为改变，POSIX 不变。

## 迁移

1. 在提供方的 `terminalEnvironment()` 中返回该字段：

   ```ts
   const foreground = { available: false as const, reason: 'ConPTY reports only the shell process group' }
   ```

   只有 `inspectForeground()` 能返回区别于 shell 的进程组时才用 `{ available: true }`。
2. 针对 `@deepseek-ai/dsh-subprocess` 运行类型检查；每个实现都必须作答，缺省直接编译失败。
3. 在报告不可用的提供方上，确认终端里的交互程序不再被当作空闲 shell：发送改为在输出静默后结算，不再声明已到提示符。
4. 确认 POSIX 终端仍会立即结算就绪发送，前台嵌套程序仍显示为 `not-ready`。
