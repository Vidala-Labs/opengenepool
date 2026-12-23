import { describe, it, expect } from 'vitest'
import { createInMemoryGenomeSource } from './genomeSource.js'
import { Annotation } from './annotation.js'
import { Span, Range } from './dna.js'

const ann = (id, ...ranges) => new Annotation({
  id, type: 'gene', span: new Span(ranges.map(([s, e]) => new Range(s, e)))
})
const ids = result => result.annotations.map(a => a.id)

describe('createInMemoryGenomeSource', () => {
  describe('fetchAnnotations', () => {
    it('returns overlapping annotations using half-open bounds, ordered by start', async () => {
      const source = createInMemoryGenomeSource({
        length: 1000,
        annotations: [ann('after', [200, 300]), ann('in', [150, 160]), ann('spans', [50, 500]), ann('before', [0, 100])]
      })
      expect(ids(await source.fetchAnnotations(100, 200))).toEqual(['spans', 'in'])
    })

    it('returns a multi-range annotation when the window falls in the gap between ranges', async () => {
      const source = createInMemoryGenomeSource({ length: 1000, annotations: [ann('exons', [0, 100], [800, 900])] })
      expect(ids(await source.fetchAnnotations(400, 500))).toEqual(['exons'])
    })

    it('puts a zero-length feature in exactly one of two adjacent windows', async () => {
      const source = createInMemoryGenomeSource({
        length: 60000, annotations: [ann('join', [20000, 20000]), ann('start', [0, 0]), ann('end', [60000, 60000])]
      })
      const windows = [[0, 20000], [20000, 40000], [40000, 60000]]
      const found = await Promise.all(windows.map(async w => ids(await source.fetchAnnotations(...w))))
      expect(found).toEqual([['start'], ['join'], ['end']])

      const zoomed = await Promise.all(windows.map(w => source.fetchAnnotations(...w, { basesPerLine: 1000 })))
      expect(zoomed.map(r => r.bins)).toEqual([
        [{ start: 0, end: 10, count: 1 }], [{ start: 20000, end: 20010, count: 1 }], [{ start: 59990, end: 60000, count: 1 }]
      ])
    })

    it('matches a brute-force overlap scan', async () => {
      const annotations = Array.from({ length: 500 }, (_, i) => {
        const start = (i * 7919) % 9000
        return ann(`a${i}`, [start, start + 1 + (i * 31) % 700])
      })
      const source = createInMemoryGenomeSource({ length: 10000, annotations })
      for (let start = 0; start < 10000; start += 370) {
        const end = Math.min(10000, start + 450)
        const expected = annotations.filter(a => a.overlaps(start, end)).map(a => a.id).sort()
        expect(ids(await source.fetchAnnotations(start, end)).sort()).toEqual(expected)
      }
    })

    it('returns a feature that crosses the origin from both ends of a circular genome', async () => {
      const source = createInMemoryGenomeSource({
        length: 10000, circular: true, annotations: [ann('w', [9900, 10000], [0, 100])]
      })
      expect(source.circular).toBe(true)
      expect(ids(await source.fetchAnnotations(0, 1000))).toEqual(['w'])
      expect(ids(await source.fetchAnnotations(5000, 6000))).toEqual([])
      expect(ids(await source.fetchAnnotations(9000, 10000))).toEqual(['w'])
      expect(ids(await source.fetchAnnotations(0, 10000))).toEqual(['w'])

      // Too small to draw: counted once, where it starts
      const { annotations, bins } = await source.fetchAnnotations(0, 10000, { basesPerLine: 100000 })
      expect(annotations).toEqual([])
      expect(bins).toEqual([{ start: 9000, end: 10000, count: 1 }])
    })

    it('accepts plain-object annotations', async () => {
      const source = createInMemoryGenomeSource({
        length: 100, annotations: [{ id: 'p', type: 'gene', span: { ranges: [new Range(5, 10)] } }]
      })
      const { annotations } = await source.fetchAnnotations(0, 100)
      expect(annotations[0]).toBeInstanceOf(Annotation)
    })

    it('summarizes features too small to see, and keeps larger ones', async () => {
      // 100 kb per line: 1 kb bins, and features under 500 bases are summarized
      const source = createInMemoryGenomeSource({
        length: 1000000,
        annotations: [ann('tiny1', [100, 150]), ann('tiny2', [900, 950]), ann('tiny3', [5000, 5010]), ann('big', [2000, 9000])]
      })
      const result = await source.fetchAnnotations(0, 100000, { basesPerLine: 100000 })
      expect(ids(result)).toEqual(['big'])
      expect(result.bins).toEqual([
        { start: 0, end: 1000, count: 2 },
        { start: 5000, end: 6000, count: 1 }
      ])
    })

    it('counts a summarized feature once across adjacent windows', async () => {
      const source = createInMemoryGenomeSource({ length: 1000000, annotations: [ann('edge', [99950, 100050])] })
      const options = { basesPerLine: 100000 }
      const left = await source.fetchAnnotations(0, 100000, options)
      const right = await source.fetchAnnotations(100000, 200000, options)
      expect([...left.bins, ...right.bins]).toEqual([{ start: 99000, end: 100000, count: 1 }])
    })
  })

  describe('fetchSequence', () => {
    it('returns the half-open slice', async () => {
      const source = createInMemoryGenomeSource({ sequence: 'ATCGGG' })
      expect(source.length).toBe(6)
      expect(await source.fetchSequence(1, 4)).toBe('TCG')
    })

    it('is absent when there is no sequence', () => {
      expect(createInMemoryGenomeSource({ length: 10 }).fetchSequence).toBeUndefined()
    })
  })

  it('rejects a missing length or one that disagrees with the sequence', () => {
    expect(() => createInMemoryGenomeSource({})).toThrow(/length/)
    expect(() => createInMemoryGenomeSource({ length: 5, sequence: 'ATCG' })).toThrow(/length/)
  })
})
