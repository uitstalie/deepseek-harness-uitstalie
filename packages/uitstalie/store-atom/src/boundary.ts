/**
 * Write-boundary enforcement for the reserved `.dsh/rules` and `.dsh/skills`
 * namespaces. Model-facing generic file tools and any other write-lease tool
 * that names a reserved path are refused and pointed at `manage_rules` /
 * `manage_skills`; the filesystem intent slots refuse the same targets so a
 * caller cannot bypass the tool check by resolving the path itself. The store
 * domain atoms write through `ctx.fs` directly with their own validation and
 * conditional guards, so they are not routed through these model-facing tools.
 * @module @deepseek-ai/dsh-store-atom/boundary
 */

import { FsError } from '@deepseek-ai/dsh-fs'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'

/** Reserved namespace occurrence in a raw path or patch document. */
const RESERVED_STORE_PATH = /(?:^|[\\/\s'"`:])\.dsh[\\/]{1,2}(?:rules|skills)(?:[\\/]|$)/iu

/** Tools that own the reserved namespaces and are allowed to mutate them. */
const AUTHORIZED_TOOLS = new Set(['manage_rules', 'manage_skills'])

/** Whether a string mentions a reserved `.dsh/rules` or `.dsh/skills` path. */
function mentionsReservedPath(value: string): boolean {
  return RESERVED_STORE_PATH.test(value)
}

/** Recursively inspect tool arguments for a reserved store path. */
function argumentsMentionReservedPath(value: unknown): boolean {
  if (typeof value === 'string') return mentionsReservedPath(value)
  if (Array.isArray(value)) return value.some(argumentsMentionReservedPath)
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some(argumentsMentionReservedPath)
  }
  return false
}

/**
 * Deny a model-facing tool call that would mutate `.dsh/rules` or `.dsh/skills`
 * outside the domain tools. Read tools and unrelated `.dsh` paths are unaffected.
 * @param exec - the pending tool execution carrying its definition and arguments.
 * @returns an actionable refusal, or undefined when the call is allowed.
 */
export function reservedStoreWriteDenial(exec: Readonly<ToolExecution>): string | undefined {
  if (exec.definition?.lease !== 'write') return undefined
  if (AUTHORIZED_TOOLS.has(exec.name)) return undefined
  if (!argumentsMentionReservedPath(exec.arguments)) return undefined
  return 'cannot modify `.dsh/rules` or `.dsh/skills` with a generic file tool: those namespaces require namespace '
    + 'validation, duplicate refusal, and version-guarded writes. Use `manage_rules` for rules and `manage_skills` '
    + 'for skills; reads and other `.dsh` files are unaffected.'
}

/**
 * Refuse a filesystem intent targeting `.dsh/rules` or `.dsh/skills`.
 * @param fs - filesystem used to map the target to its process path.
 * @param target - resolved target about to be mutated.
 * @throws {FsError} `FS_POLICY_DENIED` naming the domain tools to use instead.
 */
export function assertReservedStoreTarget(fs: FileSystem, target: FsTarget): void {
  const path = fs.processPath(target)
  if (!mentionsReservedPath(path)) return
  throw new FsError(
    `cannot modify "${path}": .dsh/rules and .dsh/skills require namespace validation, duplicate refusal, and `
    + 'version-guarded writes; use manage_rules or manage_skills',
    'FS_POLICY_DENIED',
  )
}

/**
 * Wrap a filesystem provider's mutation methods so raw writes, edits, patches,
 * moves, deletes, and removals touching `.dsh/rules` or `.dsh/skills` are
 * refused even when they do not pass through a model-facing tool or intent
 * slot. The store atom captures the original methods before installing this
 * boundary and calls them only after its own namespace validation and
 * conditional guards.
 * @param fs - the mounted filesystem service to wrap.
 * @returns a disposer restoring the original methods.
 */
export function installFsWriteBoundary(fs: FileSystem): () => void {
  const writeText = fs.writeText.bind(fs)
  const writeBytes = fs.writeBytes.bind(fs)
  const editText = fs.editText.bind(fs)
  const patchText = fs.patchText.bind(fs)
  const deleteFile = fs.deleteFile.bind(fs)
  const moveFile = fs.moveFile.bind(fs)
  const remove = fs.remove.bind(fs)

  fs.writeText = async (target, content, expected, signal, sandboxPolicy) => {
    assertReservedStoreTarget(fs, target)
    return await writeText(target, content, expected, signal, sandboxPolicy)
  }
  fs.writeBytes = async (target, data, expected, signal, sandboxPolicy) => {
    assertReservedStoreTarget(fs, target)
    return await writeBytes(target, data, expected, signal, sandboxPolicy)
  }
  fs.editText = async (target, edit, expected, signal, sandboxPolicy) => {
    assertReservedStoreTarget(fs, target)
    return await editText(target, edit, expected, signal, sandboxPolicy)
  }
  fs.patchText = async (target, hunks, expected, signal, sandboxPolicy) => {
    assertReservedStoreTarget(fs, target)
    return await patchText(target, hunks, expected, signal, sandboxPolicy)
  }
  fs.deleteFile = async (target, expected, signal, sandboxPolicy) => {
    assertReservedStoreTarget(fs, target)
    return await deleteFile(target, expected, signal, sandboxPolicy)
  }
  fs.moveFile = async (source, destination, options, signal, sandboxPolicy) => {
    assertReservedStoreTarget(fs, source)
    assertReservedStoreTarget(fs, destination)
    return await moveFile(source, destination, options, signal, sandboxPolicy)
  }
  fs.remove = async (target, options, signal, sandboxPolicy) => {
    assertReservedStoreTarget(fs, target)
    await remove(target, options, signal, sandboxPolicy)
  }

  return () => {
    fs.writeText = writeText
    fs.writeBytes = writeBytes
    fs.editText = editText
    fs.patchText = patchText
    fs.deleteFile = deleteFile
    fs.moveFile = moveFile
    fs.remove = remove
  }
}
