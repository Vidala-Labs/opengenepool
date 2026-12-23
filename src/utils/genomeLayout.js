/**
 * Line layout for the genome viewer. Every line has the same height, so the page
 * height is known without loading the features on it; features that don't fit in
 * a line's rows are counted instead.
 */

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

function withBounds(annotations) {
  return annotations.map(annotation => {
    const { start, end } = annotation.bounds
    return { annotation, start, end }
  }).sort(byStart)
}

/** Drop the mRNA, CDS etc. that lie within a gene, leaving one feature per gene. */
export function collapseGeneParts(annotations) {
  // With genes visited in start order, a gene contains this feature exactly when
  // the furthest gene end so far reaches the feature's end.
  const isPart = item => GENE_PARTS.has(item.annotation.type)
  const items = withBounds(annotations).sort((a, b) => a.start - b.start || isPart(a) - isPart(b))
  const kept = []
  let furthestGeneEnd = -1

  for (const item of items) {
    if (item.annotation.type === 'gene') furthestGeneEnd = Math.max(furthestGeneEnd, item.end)
    if (isPart(item) && item.end <= furthestGeneEnd) continue
    kept.push(item.annotation)
  }
  return kept
}

/**
 * Lay out the lines firstLine..lastLine (inclusive).
 *
 * @returns {Array<{index, start, end, items, hiddenCount, bins}>} where items are
 *   { annotation, id, row, x, width, segments: [{x, width, fadeStart, fadeEnd}], isStart, isEnd } with
 *   pixel positions relative to the start of the line
 */
export function layoutGenomeLines({ annotations, bins, firstLine, lastLine, basesPerLine, pixelsPerBase, length, maxRows }) {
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

  for (const { annotation, start, end } of withBounds(annotations)) {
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
        row,
        ...box,
        segments: annotation.span.ranges.flatMap(range => layoutSegment(line, range)),
        isStart: start >= line.start,
        isEnd: end <= line.end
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
