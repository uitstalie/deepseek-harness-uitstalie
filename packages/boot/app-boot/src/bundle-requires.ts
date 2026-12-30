/**
 * Bundle requirement declarations: validation, cycle detection, and dependency-first ordering.
 * @module @deepseek-ai/dsh-app-boot/bundle-requires
 */

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/[a-z0-9][a-z0-9._~-]*|[a-z0-9][a-z0-9._~-]*)$/u

/** Why a `dsh.bundle.requires` declaration is invalid. */
export type BundleRequiresErrorCode = 'not-array' | 'invalid' | 'self' | 'duplicate'

/** A bundle declared a malformed or cyclic `dsh.bundle.requires` value. */
export class BundleRequiresError extends /* plain-error: legacy */ Error {
  /**
   * @param message - Explicit diagnostic naming the bundle and the bad declaration.
   * @param packageName - Bundle that declared the value.
   * @param code - Stable reason category.
   */
  constructor(message: string, readonly packageName: string, readonly code: BundleRequiresErrorCode) {
    super(message)
    this.name = 'BundleRequiresError'
  }
}

/**
 * Validate a bundle's `dsh.bundle.requires` declaration.
 * @param value - Raw manifest value; absent means no requirements.
 * @param packageName - Bundle package name, rejected as a self requirement.
 * @returns Required bundle package names in declaration order.
 * @throws {BundleRequiresError} When the value is not an array, has an invalid name, requires itself, or repeats a name.
 */
export function parseBundleRequires(value: unknown, packageName: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    throw new BundleRequiresError(`bundle ${packageName} declares dsh.bundle.requires that is not an array of package names`, packageName, 'not-array')
  }
  const requires: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || !PACKAGE_NAME.test(item)) {
      throw new BundleRequiresError(`bundle ${packageName} declares invalid dsh.bundle.requires entry ${JSON.stringify(item)}`, packageName, 'invalid')
    }
    if (item === packageName) {
      throw new BundleRequiresError(`bundle ${packageName} requires itself in dsh.bundle.requires`, packageName, 'self')
    }
    if (requires.includes(item)) {
      throw new BundleRequiresError(`bundle ${packageName} repeats ${item} in dsh.bundle.requires`, packageName, 'duplicate')
    }
    requires.push(item)
  }
  return requires
}

/**
 * Find one dependency cycle in a bundle requirement graph.
 * @param graph - Requirement edges by bundle name.
 * @param roots - Names to search from; omission searches every node in the graph.
 * @returns The cycle path with its repeated start at the end, or undefined when the reachable graph is acyclic.
 */
export function findBundleRequiresCycle(
  graph: ReadonlyMap<string, readonly string[]>,
  roots: readonly string[] = [...graph.keys()],
): string[] | undefined {
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const stack: string[] = []
  const visit = (name: string): string[] | undefined => {
    if (visiting.has(name)) return [...stack.slice(stack.indexOf(name)), name]
    if (visited.has(name)) return undefined
    visiting.add(name)
    stack.push(name)
    for (const child of graph.get(name) ?? []) {
      const cycle = visit(child)
      if (cycle !== undefined) return cycle
    }
    stack.pop()
    visiting.delete(name)
    visited.add(name)
    return undefined
  }
  for (const root of [...new Set(roots)].sort()) {
    const cycle = visit(root)
    if (cycle !== undefined) return cycle
  }
  return undefined
}

/**
 * Order selected bundles with every required bundle before its dependents.
 * Existing entries keep their relative order; a bundle whose requirement is later moves before it.
 * @param selected - Current ordered bundle names.
 * @param graph - Requirement edges by bundle name.
 * @returns A new order with each required bundle before the first selected dependent that needs it.
 */
export function orderBundlesWithRequires(
  selected: readonly string[],
  graph: ReadonlyMap<string, readonly string[]>,
): string[] {
  const bundles = [...selected]
  let moved = true
  while (moved) {
    moved = false
    for (let index = 0; index < bundles.length; index++) {
      const name = bundles[index] as string
      for (const required of graph.get(name) ?? []) {
        const dependencyIndex = bundles.indexOf(required)
        if (dependencyIndex > index) {
          bundles.splice(dependencyIndex, 1)
          bundles.splice(index, 0, required)
          moved = true
          break
        }
      }
      if (moved) break
    }
  }
  return bundles
}

/**
 * Compute the dependency-first order of a requirement closure.
 * @param roots - Bundles whose requirements are traversed.
 * @param graph - Requirement edges by bundle name.
 * @returns Every reachable bundle, required bundles before their dependents.
 * @throws {BundleRequiresError} When the reachable graph contains a cycle.
 */
export function orderBundleRequires(
  roots: readonly string[],
  graph: ReadonlyMap<string, readonly string[]>,
): string[] {
  const cycle = findBundleRequiresCycle(graph, roots)
  if (cycle !== undefined) {
    throw new BundleRequiresError(`bundle requirements form a cycle: ${cycle.join(' -> ')}`, cycle[0] as string, 'invalid')
  }
  const order: string[] = []
  const visited = new Set<string>()
  const visit = (name: string): void => {
    if (visited.has(name)) return
    visited.add(name)
    for (const required of graph.get(name) ?? []) visit(required)
    order.push(name)
  }
  for (const root of roots) visit(root)
  return order
}
