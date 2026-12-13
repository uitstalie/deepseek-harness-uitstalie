# Agent Note: A package-local tsdown config replaces the root one

Status: implemented

English | [中文](2026-12-13-package-local-tsdown-configs-bypass-root-transforms.zh.md)

## Problem

The root `tsdown.config.ts` mounts what every bundle in this repository needs: the client-face split, the `noExternal` policy, and `decoratorPlugin()`, which lowers standard decorators. A package that needs a bespoke entry writes its own `defineConfig` and inherits none of it — silently, because a build that produces a syntactically valid file looks identical to one that produces a broken file. Three packages do that today with `noExternal: [/.*/]`, which makes the bundler resolve workspace imports through the `tsconfig` `paths` mapping to `src/` instead of `lib/`. The TypeScript transform strips types but leaves standard decorators, so `packages/experimental/environment/lib/daemon.js` shipped `@Remote` method decorators. Node rejects the file outright, so every path that spawned that daemon was broken; the failure first surfaced as a Web worker transform error, because that transform parses the artifact with a plain JavaScript parser.

## Decision

A package-local `tsdown` config that bundles sources mounts `decoratorPlugin()` itself. The rule is not "copy the root config": it is that a config replacing the root's plugin list owns the transforms the inlined sources need, and `noExternal` is the marker that sources are inlined.

The lowering lives in a leaf module, `packages/typert/generator/src/decorator-lowering.ts`, and every config imports it from that source — never from a built `lib/` entry. A config is loaded by lanes that have no build output at all: `verify-client-packages` reads the package configs on a clean checkout, so a `lib/` import fails that lane with `ERR_MODULE_NOT_FOUND`, and the build-lane parse gate cannot report it because it runs after the build. The leaf module carries only a `typescript` import, so Node's type stripping can execute it.

The build lane also gains `verify-built-lib-parse`: every `lib/**/*.js` is parsed with `node --check`, with no package allowlist. It runs in `ci-build` after the build it needs, because the static lane does not build and would scan whatever artifacts happen to exist.

## Alternatives considered

**Strip decorators in the consumer that parses the artifact.** It loses because the consumer was a Web worker transform: an artifact that Node cannot load is a defect in the build, and teaching each reader to tolerate it moves the report away from the config that produced it.

**Point the package configs at `lib` and drop `noExternal`.** It loses because those entries are published alone to other machines — the environment daemon is copied to a remote host — so they must carry their dependencies.

**Put the parse gate in the static lane.** It loses because that lane has no build output: it would pass vacuously on a clean checkout and scan stale files on a warm one, which is worse than no gate.

**Rely on review to keep plugin lists complete.** It loses because the diff that introduces the omission adds only a build config; nothing in the review shows the emitted file.

## Consequences

A new package-local config that bundles sources must state its transforms, and the parse gate turns a forgotten one into a CI failure on the artifact rather than a consumer crash weeks later. The gate parses roughly 5,300 files in about thirteen seconds at twenty-four workers, which is the cost of not trusting the config list.
