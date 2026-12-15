/** Electron Node-mode startup, with private shell launchers scoped to package installation. */

import { delimiter } from 'node:path'

/**
 * Read the inherited executable search path, under either spelling the host uses.
 *
 * Windows environments commonly carry `Path` rather than `PATH`; reading only the
 * upper-case name would drop the search path and leave a child process with the
 * launcher directory alone.
 * @param environment - Environment Desktop inherited.
 * @returns The inherited search path.
 * @throws Error when the environment carries no search path at all.
 */
function inheritedPath(environment: NodeJS.ProcessEnv): string {
  const name = Object.keys(environment).find(candidate => candidate.toUpperCase() === 'PATH')
  const value = name === undefined ? undefined : environment[name]
  if (value === undefined || value === '') {
    throw /* plain-error: legacy */ new Error('desktop: the inherited environment has no PATH; a package shell launcher cannot resolve pnpm or node without it')
  }
  return value
}

/**
 * Select Electron's Node mode and the shell launcher used by package scripts.
 * @param executable - Electron executable running the application.
 * @param bin - Directory containing the node shell launcher.
 * @param environment - Caller environment preserved for plugin execution.
 * @returns Environment for a Node-mode child process.
 * @throws Error when a launcher directory is requested for an environment with no PATH.
 */
export function desktopNodeEnvironment(executable: string, bin: string | undefined, environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (bin === undefined) return { ...environment, ELECTRON_RUN_AS_NODE: '1' }
  return {
    ...environment,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_DESKTOP_NODE_EXECUTABLE: executable,
    PATH: `${bin}${delimiter}${inheritedPath(environment)}`,
  }
}
