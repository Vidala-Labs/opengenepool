import { describe, it, expect, vi } from 'vitest'
import { fetchSpanSequence } from './spanSequence.js'
import { createInMemoryGenomeSource } from './genomeSource.js'
import { Span, Range, Orientation, iterateSequence } from './dna.js'

const sequence = 'ATCGGNRYTTACGgatcCATGCCAGTTTAACGGA'
const source = createInMemoryGenomeSource({ sequence })
const { PLUS, MINUS, NONE } = Orientation

describe('fetchSpanSequence', () => {
  it.each([
    ['plus', [[2, 9, PLUS]]],
    ['minus', [[2, 9, MINUS]]],
    ['undirected', [[2, 9, NONE]]],
    ['plus exons', [[0, 5, PLUS], [10, 20, PLUS]]],
    ['minus exons, joined in coding order', [[0, 5, MINUS], [10, 20, MINUS]]],
    ['mixed strands', [[0, 5, MINUS], [10, 20, PLUS], [22, 30, MINUS]]],
    ['with a cursor', [[4, 4, NONE], [10, 20, PLUS]]]
  ])('matches SequenceEditor for %s', async (_, ranges) => {
    const span = new Span(ranges.map(r => new Range(...r)))
    const expected = [...iterateSequence(span, sequence)].map(b => b.letter).join('')
    expect(await fetchSpanSequence(source, span.ranges)).toBe(expected)
  })

  it('refuses more than the limit without fetching anything', async () => {
    const fetchSequence = vi.fn()
    const ranges = [new Range(0, 60), new Range(100, 160)]
    await expect(fetchSpanSequence({ length: 1000, fetchSequence }, ranges, { maxLength: 100 })).rejects.toThrow(/120 bp.*100 bp/)
    expect(fetchSequence).not.toHaveBeenCalled()
  })

  it('rejects a response of the wrong length', async () => {
    const short = { length: 1000, fetchSequence: async () => 'ATC' }
    await expect(fetchSpanSequence(short, [new Range(0, 10)])).rejects.toThrow(/expected 10/i)
  })
})
