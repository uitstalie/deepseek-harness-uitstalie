/**
 * The decorator-lowering half of the tsdown plugin face, split into a leaf module.
 *
 * Both the root build config and the package-local configs that bundle sources mount this transform, and
 * those configs load before any `lib/` artifact exists, so the module they import must stay free of
 * workspace imports and of TypeScript syntax Node cannot strip.
 *
 * @module @deepseek-ai/dsh-typert-generator/decorator-lowering
 */

import ts from 'typescript'

/** The subset of the rolldown plugin contract used here (structural; avoids a rolldown type dependency). */
export interface DecoratorPlugin {
  name: string
  transform: {
    filter: { id: RegExp }
    handler: (code: string, id: string) => { code: string; map: string | undefined } | undefined
  }
}

/** A module id whose path (before any `?query`) names a TypeScript source. */
const TYPESCRIPT_MODULE = /^[^?]*\.[cm]?tsx?(?:\?|$)/
const DECORATOR_SYNTAX = /^\s*@[A-Za-z_$][\w$]*/m

/**
 * Lower standard TypeScript decorators without reading or writing metadata.
 * @returns a rolldown-compatible transform without metadata generation or artifact writes.
 */
export function decoratorPlugin(): DecoratorPlugin {
  return {
    name: 'dsh-decorators',
    transform: {
      // Rolldown evaluates the id filter natively, so non-TypeScript modules
      // never cross into this JavaScript hook.
      filter: { id: TYPESCRIPT_MODULE },
      handler(code, id) {
        if (!TYPESCRIPT_MODULE.test(id) || !DECORATOR_SYNTAX.test(code)) return
        const file = id.replace(/\?.*$/su, '')
        const result = ts.transpileModule(code, {
          fileName: file,
          compilerOptions: {
            target: ts.ScriptTarget.ES2024,
            module: ts.ModuleKind.ESNext,
            ...(file.endsWith('x') ? { jsx: ts.JsxEmit.ReactJSX } : {}),
            sourceMap: true,
          },
        })
        return {
          code: result.outputText.replace(/\n?\/\/# sourceMappingURL=.*$/u, '\n'),
          map: result.sourceMapText,
        }
      },
    },
  }
}
