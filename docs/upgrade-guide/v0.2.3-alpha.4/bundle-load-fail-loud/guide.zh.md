---
kind: upgrade-guide
description: "清单里列出的 bundle 无法解析、读取或应用时，启动现在直接失败，而不再从组合里静默跳过。"
---

# 坏 bundle 直接启动失败，不再被跳过

[English](guide.md) | 中文

## 变更

`loadProfileDirectory()` 过去把 bundle 解析、清单读取、平台预检与 patch 解析包在同一个 `try` 里，任何失败都记成一条 `skippedBundles`。清单里列出的 bundle 无法解析、读取或应用时，应用照样启动，只是它的行从组合里静默消失，且什么都不打印。

现在只有准入策略仍然跳过：不支持的 Host 平台，以及 profile 未豁免其 DSH 版本要求的 bundle，仍记入 `skippedBundles` 并保留已保存的选择。其余失败一律从 [`loadProfileDirectory()`](../../../../packages/boot/app-boot/src/profile.ts) 抛出并带上 bundle 名——包无法解析、清单读不出或解析失败、声明里没有 `dsh.bundle`、声明的 patch 文件读不出或解析失败。`readProfileManifest()` 在解析失败时也会带上清单路径，不再只抛一个裸的 `JSON.parse` 消息。

受影响：`$DSH_HOME/profiles/<profile>/` 下列出了缺失 bundle、`package.json` 损坏、或 `dsh.bundle.patch` 指向无法解析文件的 profile；读取 `skippedBundles` 的工具。

## 迁移

1. 升级后启动 `dsh`。若启动失败，报错会点名 profile 清单或 bundle 与出问题的文件。
2. 修好被点名的 bundle：解析不到就重装，清单或 patch 解析失败就修 JSON/YAML 语法，缺 `dsh.bundle` 就补回声明。
3. 如果这个 bundle 本来就不属于本次安装，把它从 `$DSH_HOME/profiles/<profile>/package.json` 的 `bundles` 列表里删掉，而不是留一个加载不了的层。
4. 确认 `dsh` 能启动，且 `skippedBundles` 只剩下平台或版本要求被拦下的 bundle。
