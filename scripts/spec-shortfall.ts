/**
 * Spec shortfall: which collected specs a run never executed. Both browser lanes
 * and the coverage-exempt job compare what Vitest listed for their selection
 * against what their JSON reports say ran, so a lane that stops early leaves a
 * named gap instead of a smaller green result.
 */

/**
 * Specs a lane collected but never executed, counting each module separately so
 * a sliced file missing one slice leaves one entry.
 * @param collected - one repository-relative file per module the lane selected.
 * @param executed - one repository-relative file per module that actually ran.
 * @returns the collected files with no matching execution, in collection order.
 */
export function missingSpecs(collected: readonly string[], executed: readonly string[]): string[] {
  const remaining = new Map<string, number>()
  for (const file of collected) remaining.set(file, (remaining.get(file) ?? 0) + 1)
  for (const file of executed) {
    const count = remaining.get(file)
    if (count !== undefined && count > 0) remaining.set(file, count - 1)
  }
  return [...remaining].flatMap(([file, count]) => Array.from({ length: Math.max(0, count) }, () => file))
}
