import { Orientation, reverseComplement } from './dna.js'

/**
 * Fetch the bases of several ranges and join them in coding order, matching
 * iterateSequence(): minus-strand ranges are reverse complemented, and the range
 * order is reversed when the first range is on the minus strand.
 *
 * @param {import('./genomeSource.js').GenomeSource} source
 * @param {Range[]} ranges
 * @param {{maxLength?: number, signal?: AbortSignal}} [options]
 * @returns {Promise<string>}
 */
export async function fetchSpanSequence(source, ranges, { maxLength = Infinity, signal } = {}) {
  const total = ranges.reduce((sum, range) => sum + range.length, 0)
  if (total > maxLength) {
    throw new RangeError(`${total.toLocaleString()} bp is over the ${maxLength.toLocaleString()} bp limit`)
  }

  const nonEmpty = ranges.filter(range => range.length > 0)
  if (ranges[0]?.orientation === Orientation.MINUS) nonEmpty.reverse()

  const parts = await Promise.all(nonEmpty.map(async ({ start, end, orientation }) => {
    const bases = await source.fetchSequence(start, end, { signal })
    if (bases.length !== end - start) {
      throw new Error(`Expected ${end - start} bases from the sequence source but received ${bases.length}`)
    }
    return orientation === Orientation.MINUS ? reverseComplement(bases) : bases
  }))
  return parts.join('')
}
