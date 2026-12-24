import { defineConfig } from 'tsdown'

/**
 * The models.dev package ships one entry: the catalog and route service
 * (`index`), referenced by package.json exports. Declarations come from
 * `tsc -b` (dts: false).
 */
export default defineConfig({
  entry: ['lib/types/index.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
})
