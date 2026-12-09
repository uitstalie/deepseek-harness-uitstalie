/**
 * Content-defined chunking (FastCDC-style) for the file-history spike.
 *
 * A 32-bit gear table and a 16-bit mask give an average chunk of 64 KiB with
 * 16 KiB minimum and 256 KiB maximum. The cut decision depends only on a
 * rolling hash of the bytes, so an insertion shifts only the chunks around it.
 * @module spike/file-history/chunking
 */

/** Smallest chunk emitted unless the file ends earlier. */
export const MIN_CHUNK = 16 * 1024

/** Largest chunk emitted. */
export const MAX_CHUNK = 256 * 1024

/** Rolling-hash bits below the average; 16 bits gives the 64 KiB average. */
const MASK = (1 << 16) - 1

/** Gear table seeded so snapshots are reproducible across processes. */
const GEAR: Uint32Array = (() => {
  const table = new Uint32Array(256)
  let state = 0x9e3779b9
  for (let index = 0; index < 256; index += 1) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    table[index] = state >>> 0
  }
  return table
})()

/**
 * Cut one buffer at content-defined boundaries.
 * @param data - file bytes.
 * @returns chunk views in file order; their concatenation equals `data`.
 */
export function chunkify(data: Uint8Array): Uint8Array[] {
  const chunks: Uint8Array[] = []
  let start = 0
  while (start < data.length) {
    const max = Math.min(start + MAX_CHUNK, data.length)
    const min = Math.min(start + MIN_CHUNK, data.length)
    let hash = 0
    let end = max
    for (let index = start; index < max; index += 1) {
      hash = ((hash << 1) + GEAR[data[index] as number]) | 0
      if (index + 1 >= min && (hash & MASK) === 0) {
        end = index + 1
        break
      }
    }
    chunks.push(data.subarray(start, end))
    start = end
  }
  return chunks
}
