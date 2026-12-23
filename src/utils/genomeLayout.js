/**
 * Line layout for the genome viewer. Every line has the same height, so the page
 * height is known without loading the features on it; features that don't fit in
 * a line's rows are counted instead.
 */

import { getStretches } from './circularSpan.js'

// Browsers cap element height (Firefox near 17.9M px, Chrome near 33.5M px).
export const MAX_SCROLL_HEIGHT = 16000000

const ZOOM_STEPS = [1, 2, 5]
const MIN_BASES_PER_LINE = 1000
const ROW_GAP = 2

// Parts of a gene that repeat its extent, and are redundant when zoomed out
const GENE_PARTS = new Set(['mRNA', 'CDS', 'exon', 'intron', "5'UTR", "3'UTR"])

function formatZoom(bases) {
  return bases >= 1000000 ? `${bases / 1000000}Mbp` : `${bases / 1000}kbp`
}

/** Zoom options, in bases per line, whose total page height a browser can display. */
export function getGenomeZooms(length, lineHeight) {
  const zooms = []
  for (let scale = MIN_BASES_PER_LINE; scale < length; scale *= 10) {
    for (const step of ZOOM_STEPS) {
      const value = scale * step
      if (value < length && Math.ceil(length / value) * lineHeight <= MAX_SCROLL_HEIGHT) {
        zooms.push({ value, label: formatZoom(value) })
      }
    }
  }
  zooms.push({ value: Math.max(length, 1), label: 'full' })
  return zooms
}

const byStart = (a, b) => a.start - b.start || b.end - a.end

// One item per annotation, or two for one that crosses the origin
function toItems(annotations, genome) {
  return annotations.flatMap(annotation =>
    getStretches(annotation.span, genome).map(stretch => ({ annotation, ...stretch }))
  ).sort(byStart)
}

/**
 * Drop the mRNA, CDS etc. that lie within a gene, leaving one feature per gene.
 *
 * @param {Annotation[]} annotations
 * @param {{length?: number, circular?: boolean}} [genome]
 */
export function collapseGeneParts(annotations, genome = {}) {
  // With genes visited in start order, a gene contains this feature exactly when
  // the furthest gene end so far reaches the feature's end.
  const isPart = item => GENE_PARTS.has(item.annotation.type)
  const items = toItems(annotations, genome).sort((a, b) => a.start - b.start || isPart(a) - isPart(b))
  const kept = new Set()
  let furthestGeneEnd = -1

  for (const item of items) {
    if (item.annotation.type === 'gene') furthestGeneEnd = Math.max(furthestGeneEnd, item.end)
    if (isPart(item) && item.end <= furthestGeneEnd) continue
    kept.add(item.annotation)
  }
  return [...kept]
}

/**
 * Lay out the lines firstLine..lastLine (inclusive).
 *
 * @returns {Array<{index, start, end, items, hiddenCount, bins}>} where items are
 *   { annotation, id, key, row, x, width, segments: [{x, width, fadeStart, fadeEnd}], hasIntrons,
 *   isStart, isEnd } with pixel positions relative to the start of the line. A feature that
 *   crosses the origin has two items, told apart by key.
 */
export function layoutGenomeLines({ annotations, bins, firstLine, lastLine, basesPerLine, pixelsPerBase, length, circular = false, maxRows }) {
  const lines = []
  const rowEnds = []
  const lastPossible = Math.ceil(length / basesPerLine) - 1
  for (let index = firstLine; index <= Math.min(lastLine, lastPossible); index++) {
    const start = index * basesPerLine
    lines.push({ index, start, end: Math.min(start + basesPerLine, length), items: [], hiddenCount: 0, bins: [] })
    rowEnds.push([])
  }
  if (lines.length === 0) return lines

  // Clip [start, end) to a line, in pixels; null if it falls outside
  function clip(line, start, end) {
    const from = Math.max(start, line.start)
    const to = Math.min(end, line.end)
    if (from >= to) return null
    return { x: (from - line.start) * pixelsPerBase, width: Math.max(1, (to - from) * pixelsPerBase) }
  }

  // The part of one range on a line, noting any uncertain ends that fall on it
  function layoutSegment(line, range) {
    const box = clip(line, range.start, range.end)
    if (!box) return []
    return [{
      ...box,
      fadeStart: range.startIndefinite && range.start >= line.start,
      fadeEnd: range.endIndefinite && range.end <= line.end
    }]
  }

  for (const { annotation, start, end, isStart, isEnd } of toItems(annotations, { length, circular })) {
    const ranges = annotation.span.ranges.filter(range => range.start >= start && range.end <= end)
    const from = Math.max(0, Math.floor(start / basesPerLine) - firstLine)
    const to = Math.min(lines.length - 1, Math.floor((end - 1) / basesPerLine) - firstLine)

    for (let i = from; i <= to; i++) {
      const line = lines[i]
      const box = clip(line, start, end)
      if (!box) continue

      const ends = rowEnds[i]
      let row = 0
      while (row < ends.length && ends[row] + ROW_GAP > box.x) row++
      if (row >= maxRows) {
        line.hiddenCount++
        continue
      }
      ends[row] = box.x + box.width

      line.items.push({
        annotation,
        id: annotation.id,
        key: `${annotation.id}@${start}`,
        row,
        ...box,
        segments: ranges.flatMap(range => layoutSegment(line, range)),
        hasIntrons: ranges.length > 1,
        isStart: isStart && start >= line.start,
        isEnd: isEnd && end <= line.end
      })
    }
  }

  for (const bin of bins) {
    const line = lines[Math.floor(bin.start / basesPerLine) - firstLine]
    const box = line && clip(line, bin.start, bin.end)
    if (box) line.bins.push({ ...box, count: bin.count })
  }

  return lines
}
