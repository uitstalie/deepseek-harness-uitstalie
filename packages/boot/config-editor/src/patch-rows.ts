/** Profile patch row inspection shared by the editor entry and its tests. */
import { isMap, isSeq, parseDocument } from 'yaml'

/**
 * Top-level row ids of one profile patch document, in file order.
 * @param text - the patch YAML text to read.
 * @returns the ids of rows that declare one, skipping insert entries and unparsable documents.
 */
export function patchRowIds(text: string): string[] {
  const document = parseDocument(text, { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => value }] })
  if (document.errors[0] !== undefined || !isSeq(document.contents)) return []
  const ids: string[] = []
  document.contents.items.forEach((_item, index) => {
    const row: unknown = document.getIn([index])
    if (!isMap(row) || row.has('insert')) return
    const id: unknown = document.getIn([index, 'id'])
    if (typeof id === 'string') ids.push(id)
  })
  return ids
}

/**
 * Row ids a patch rewrite would drop.
 * @param before - the patch text before the rewrite.
 * @param after - the patch text after the rewrite.
 * @returns the ids present before and absent after, in their original order.
 */
export function droppedPatchRows(before: string, after: string): string[] {
  const kept = new Set(patchRowIds(after))
  return patchRowIds(before).filter(id => !kept.has(id))
}
