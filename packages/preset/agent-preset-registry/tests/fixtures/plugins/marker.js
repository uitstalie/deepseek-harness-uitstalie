// A preset row that records its mount, so a test can observe activation timing.
import { appendFileSync } from 'node:fs'

export const name = 'marker'

export function apply(_ctx, config) {
  appendFileSync(config.path, 'mounted\n')
}
