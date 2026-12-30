/**
 * Shared rendering helpers for the generated workspace-index documents.
 * @module @deepseek-ai/dsh-tool-dsh-store/render-common
 */

/**
 * Format one date as the local ISO-8601 minute form used in generated headers.
 * @param date - instant to format.
 * @returns local timestamp such as `2026-12-18T21:05+08:00`.
 */
export function formatUpdated(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  const hours = Math.floor(Math.abs(offset) / 60)
  const minutes = Math.abs(offset) % 60
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}${sign}${pad(hours)}:${pad(minutes)}`
}

/**
 * Escape one Markdown table cell so pipes and newlines cannot split the row.
 * @param value - raw cell text.
 * @returns cell text safe inside a pipe table.
 */
export function escapeTableCell(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll(/\r?\n/gu, ' ')
}

/**
 * Strip the dynamic `updated:` header before comparing two generated bodies.
 * @param text - complete generated document.
 * @returns the text with only its `updated:` line replaced by a fixed marker.
 */
export function withoutUpdated(text: string): string {
  return text.replace(/^updated:.*$/mu, 'updated: <ignored>')
}

/**
 * Count added, removed, and modified lines between two texts.
 * @param previous - text before the change.
 * @param next - text after the change.
 * @returns line counts from the diff.
 */
export function lineDelta(previous: string, next: string): { added: number; removed: number; modified: number } {
  if (previous === next) return { added: 0, removed: 0, modified: 0 }
  const oldLines = previous.length === 0 ? [] : previous.split('\n')
  const newLines = next.length === 0 ? [] : next.split('\n')
  let prefix = 0
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix += 1
  let oldEnd = oldLines.length
  let newEnd = newLines.length
  while (oldEnd > prefix && newEnd > prefix && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1
    newEnd -= 1
  }
  const removed = oldEnd - prefix
  const added = newEnd - prefix
  const modified = Math.min(removed, added)
  return { added: added - modified, removed: removed - modified, modified }
}
