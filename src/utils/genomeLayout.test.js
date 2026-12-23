import { describe, it, expect } from 'vitest'
import { getGenomeZooms, collapseGeneParts, layoutGenomeLines, MAX_SCROLL_HEIGHT } from './genomeLayout.js'
import { Annotation } from './annotation.js'
import { Span, Range, Orientation } from './dna.js'

const ann = (id, ranges, type = 'gene', orientation = Orientation.PLUS) => new Annotation({
  id, type, span: new Span(ranges.map(([s, e]) => new Range(s, e, orientation)))
})
// 1000 bases per line at 1px per base
const layout = (annotations, options = {}) => layoutGenomeLines({
  annotations, bins: [], firstLine: 0, lastLine: 2, basesPerLine: 1000, pixelsPerBase: 1, length: 10000, maxRows: 2, ...options
})
const ids = items => items.map(i => i.id)

describe('getGenomeZooms', () => {
  it('runs from 1 kb per line to the full length', () => {
    const zooms = getGenomeZooms(3000000, 90)
    expect(zooms[0]).toEqual({ value: 1000, label: '1kbp' })
    expect(zooms.at(-2)).toEqual({ value: 2000000, label: '2Mbp' })
    expect(zooms.at(-1)).toEqual({ value: 3000000, label: 'full' })
  })

  it('omits levels whose page would be too tall for a browser', () => {
    const length = 250000000
    for (const { value } of getGenomeZooms(length, 90)) {
      expect(Math.ceil(length / value) * 90).toBeLessThanOrEqual(MAX_SCROLL_HEIGHT)
    }
    expect(getGenomeZooms(length, 90)[0].value).toBe(2000)
    expect(getGenomeZooms(100000000, 90)[0].value).toBe(1000)
  })

  it('offers only the full length for short sequences', () => {
    expect(getGenomeZooms(500, 90)).toEqual([{ value: 500, label: 'full' }])
  })
})

describe('collapseGeneParts', () => {
  it('drops mRNA and CDS inside a gene, keeping orphans and other types', () => {
    const kept = collapseGeneParts([
      ann('long', [[0, 5000]]), ann('short', [[100, 200]]),
      ann('mrna', [[300, 4000]], 'mRNA'), ann('cds', [[400, 3000]], 'CDS'),
      ann('orphan', [[4000, 6000]], 'CDS'), ann('site', [[500, 600]], 'misc_feature')
    ])
    expect(ids(kept)).toEqual(['long', 'short', 'site', 'orphan'])
  })

  it('only drops parts within the pieces of a gene that crosses the origin', () => {
    const kept = collapseGeneParts([
      ann('g', [[4900, 5000], [0, 100]]), ann('cds', [[4950, 5000], [0, 50]], 'CDS'),
      ann('elsewhere', [[2000, 2500]], 'CDS')
    ], { length: 5000, circular: true })
    expect(ids(kept).sort()).toEqual(['elsewhere', 'g'])
  })
})

describe('layoutGenomeLines', () => {
  it('describes every requested line, clipping the last to the genome', () => {
    const lines = layout([], { lastLine: 5, length: 2500 })
    expect(lines.map(l => [l.index, l.start, l.end])).toEqual([[0, 0, 1000], [1, 1000, 2000], [2, 2000, 2500]])
  })

  it('splits a feature across lines and marks its true ends', () => {
    const lines = layout([ann('a', [[900, 2100]])])
    expect(lines.map(l => l.items.map(i => [i.x, i.width, i.isStart, i.isEnd]))).toEqual([
      [[900, 100, true, false]], [[0, 1000, false, false]], [[0, 100, false, true]]
    ])
  })

  it('keeps exons as separate segments, including lines that are all intron', () => {
    const lines = layout([ann('a', [[100, 200], [300, 400], [2100, 2200]])])
    expect(lines[0].items[0].segments).toMatchObject([{ x: 100, width: 100 }, { x: 300, width: 100 }])
    expect(lines[1].items[0]).toMatchObject({ x: 0, width: 1000, segments: [] })
    expect(lines[2].items[0].segments).toMatchObject([{ x: 100, width: 100 }])
  })

  it('marks uncertain ends only on the line where they fall', () => {
    const open = new Annotation({ id: 'o', type: 'gene', span: new Span([new Range(500, 1500, Orientation.PLUS, true, true)]) })
    const lines = layout([open])
    expect(lines[0].items[0].segments[0]).toMatchObject({ fadeStart: true, fadeEnd: false })
    expect(lines[1].items[0].segments[0]).toMatchObject({ fadeStart: false, fadeEnd: true })
  })

  it('stacks overlapping features and reuses rows once clear', () => {
    const [line] = layout([ann('a', [[0, 300]]), ann('b', [[100, 400]]), ann('c', [[500, 600]])])
    expect(line.items.map(i => [i.annotation.id, i.row])).toEqual([['a', 0], ['b', 1], ['c', 0]])
    expect(line.hiddenCount).toBe(0)
  })

  it('counts features that do not fit in the available rows', () => {
    const [line] = layout(['a', 'b', 'c', 'd'].map(id => ann(id, [[0, 300]])))
    expect(line.items).toHaveLength(2)
    expect(line.hiddenCount).toBe(2)
  })

  it('draws a feature narrower than a pixel at one pixel', () => {
    const [line] = layout([ann('a', [[100, 101]])], { pixelsPerBase: 0.01 })
    expect(line.items[0].width).toBe(1)
  })

  it('draws a feature that crosses the origin at both ends of the genome only', () => {
    const wrapped = [ann('w', [[2800, 3000], [0, 100]])]
    const lines = layout(wrapped, { length: 3000, circular: true })
    expect(lines.map(l => l.items.map(i => [i.x, i.width, i.isStart, i.isEnd]))).toEqual([
      [[0, 100, false, true]], [], [[800, 200, true, false]]
    ])

    const [line] = layout(wrapped, { length: 3000, circular: true, basesPerLine: 3000, lastLine: 0 })
    expect(line.items.map(i => [i.x, i.width, i.segments.length])).toEqual([[0, 100, 1], [2800, 200, 1]])
    expect(new Set(line.items.map(i => i.key)).size).toBe(2)
  })

  it('assigns summary bins to their line', () => {
    const lines = layout([], { bins: [{ start: 1100, end: 1110, count: 3 }] })
    expect(lines[0].bins).toEqual([])
    expect(lines[1].bins).toEqual([{ x: 100, width: 10, count: 3 }])
  })
})
