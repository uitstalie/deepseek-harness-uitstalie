import { delimiter } from 'node:path'
import { expect, it } from 'vitest'
import { desktopNodeEnvironment } from '../src/node-environment.ts'

it('keeps private Desktop launchers out of the Host environment inherited by PTC', () => {
  const environment = { PATH: '/user/bin', HOME: '/user' }
  expect(desktopNodeEnvironment('/desktop/electron', undefined, environment)).toEqual({
    ...environment, ELECTRON_RUN_AS_NODE: '1',
  })
  expect(environment).toEqual({ PATH: '/user/bin', HOME: '/user' })
})

it('provides private launchers only to package installation processes', () => {
  expect(desktopNodeEnvironment('/desktop/electron', '/desktop/bin', { PATH: '/user/bin' })).toEqual({
    ELECTRON_RUN_AS_NODE: '1',
    DSH_DESKTOP_NODE_EXECUTABLE: '/desktop/electron',
    PATH: `/desktop/bin${delimiter}/user/bin`,
  })
})

it('reads the inherited search path under the spelling the host uses', () => {
  expect(desktopNodeEnvironment('C:\\desktop\\electron.exe', 'C:\\desktop\\bin', { Path: 'C:\\user\\bin' })).toEqual({
    ELECTRON_RUN_AS_NODE: '1',
    DSH_DESKTOP_NODE_EXECUTABLE: 'C:\\desktop\\electron.exe',
    Path: 'C:\\user\\bin',
    PATH: `C:\\desktop\\bin${delimiter}C:\\user\\bin`,
  })
})

it('refuses to launch a shell with only the launcher directory on PATH', () => {
  expect(() => desktopNodeEnvironment('/desktop/electron', '/desktop/bin', { HOME: '/user' }))
    .toThrow(/inherited environment has no PATH/u)
})
