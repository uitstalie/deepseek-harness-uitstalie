# Agent Note: 包内 tsdown 配置会整体替换根配置

Status: implemented

[English](2026-12-13-package-local-tsdown-configs-bypass-root-transforms.md) | 中文

## 问题

根 `tsdown.config.ts` 挂着的，是这个仓库每个产物都需要的东西：客户端面拆分、`noExternal` 策略，以及降级标准装饰器的 `decoratorPlugin()`。需要特殊入口的包会写自己的 `defineConfig`，上述三样一个都继承不到——而且是静默的，因为产出语法合法文件的构建，与产出坏文件的构建，看起来一模一样。目前有三个包这么写，并且用了 `noExternal: [/.*/]`：它让打包器经 `tsconfig` 的 `paths` 把工作区依赖解析到 `src/` 而不是 `lib/`。TypeScript 转换会剥掉类型，但会留下标准装饰器，于是 `packages/experimental/environment/lib/daemon.js` 里带着 `@Remote` 方法装饰器出厂。Node 直接拒绝该文件，因此任何 spawn 这个 daemon 的路径都是坏的；它第一次暴露是在 Web worker 的 transform 上，因为那个 transform 用普通 JavaScript 解析器读产物。

## 决定

包内 `tsdown` 配置只要打包源码，就自己挂 `decoratorPlugin()`。规则不是「照抄根配置」，而是：一个替换了根插件列表的配置，要为被内联进来的源码所需的转换负责，而 `noExternal` 正是「源码会被内联」的标志。

降级逻辑放在叶子模块 `packages/typert/generator/src/decorator-lowering.ts` 里，所有配置都从源码引它，绝不引构建产物 `lib/`。配置会被「没有构建产物」的 lane 加载：`verify-client-packages` 在干净检出上就会读包内配置，引 `lib/` 会在那条 lane 直接 `ERR_MODULE_NOT_FOUND`，而构建 lane 的解析门禁跑在构建之后、报不了这个错。叶子模块只依赖 `typescript`，Node 的类型擦除可以直接执行它。

构建 lane 同时增加 `verify-built-lib-parse`：对每个 `lib/**/*.js` 跑 `node --check`，不设包白名单。它挂在 `ci-build`、在所需的构建之后运行，因为 static lane 不构建，只会扫到恰好存在的旧产物。

## 考虑过的替代方案

**在读取产物的消费者里剥装饰器。** 不成立：那个消费者是 Web worker 的 transform；Node 加载不了的产物是构建的缺陷，教每个读者去容忍它，等于把报告从产生它的配置那里挪开。

**把包内配置指向 `lib`、去掉 `noExternal`。** 不成立：这些入口会被单独发布到别的机器——environment 的 daemon 就是要拷到远端主机——必须自带依赖。

**把解析门禁放进 static lane。** 不成立：那条 lane 没有构建产物，干净检出上会空跑通过，热检出上会扫旧文件，比没有门禁更糟。

**靠评审保证插件列表完整。** 不成立：引入遗漏的改动只增加一个构建配置，评审里看不到最终产出的文件。

## 影响

新的包内配置只要打包源码，就必须写清所需的转换；解析门禁把「漏挂」变成针对产物的 CI 失败，而不是几周后消费者的崩溃。门禁以 24 并发解析约 5,300 个文件、约 13 秒，这就是不信任配置清单的成本。
