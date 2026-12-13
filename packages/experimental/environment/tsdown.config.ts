import { readFileSync } from 'node:fs'
import { defineConfig } from 'tsdown'
import { ENVIRONMENT_CAPABILITIES, ENVIRONMENT_PROTOCOL_VERSION } from './src/protocol.ts'
// Package-local configs do not inherit the root one, so the decorator lowering
// the daemon bundle needs has to be mounted here too: `noExternal` inlines
// workspace sources, and a raw `@Remote` in the output is a syntax error for
// Node and for any plain-JS parser that reads the artifact.
import { decoratorPlugin } from '../../typert/generator/lib/types/tsdown-plugin.js'

const { version } = JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8')) as { version: string }
const { engines } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { engines: { node: string } }
const daemonBanner = `// dsh-environment-daemon ${JSON.stringify({ version, protocol: ENVIRONMENT_PROTOCOL_VERSION, capabilities: ENVIRONMENT_CAPABILITIES, node: engines.node })}`

const shared = { outDir: 'lib', format: ['esm'], platform: 'node', target: 'es2024', fixedExtension: false, dts: false, clean: false } as const

export default defineConfig([
  { ...shared, entry: { index: 'lib/types/index.js' }, plugins: [decoratorPlugin()] },
  // The daemon is copied alone to the remote machine, so it bundles every dependency.
  {
    ...shared,
    entry: { daemon: 'lib/types/daemon-entry.js' },
    noExternal: [/.*/],
    plugins: [decoratorPlugin()],
    outputOptions: { inlineDynamicImports: true, banner: daemonBanner },
  },
])
