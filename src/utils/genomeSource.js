import { Annotation } from './annotation.js'
import { Span } from './dna.js'
import { getStretches } from './circularSpan.js'

/**
 * A GenomeSource supplies a genome-scale sequence piece by piece. All
 * coordinates are fenced (0-based, half-open).
 *
 * @typedef {Object} GenomeSource
 * @property {number} length - Total length in bases
 * @property {boolean} [circular] - Whether the last base joins the first. A feature crossing that
 *   point has ranges on both sides, and is returned for windows overlapping either side.
 * @property {(start: number, end: number, options?: {basesPerLine?: number, signal?: AbortSignal}) => Promise<GenomeFeatures>} fetchAnnotations
 * @property {(start: number, end: number, options?: {signal?: AbortSignal}) => Promise<string>} [fetchSequence]
 *   Plus-strand bases. Optional; without it, features needing bases are unavailable.
 */

/**
 * @typedef {Object} GenomeFeatures
 * @property {Annotation[]} annotations - Features overlapping the range that are worth drawing individually
 * @property {Array<{start: number, end: number, count: number}>} bins - Counts of the features
 *   left out of `annotations`. Each is counted once, by its start position, so
 *   adjacent ranges never count the same feature twice.
 */

// At a given zoom, features narrower than 1/200 of a line are summarized into
// bins 1/100 of a line wide (roughly 5px and 10px on a typical display).
const MIN_FEATURE_FRACTION = 200
const BINS_PER_LINE = 100

function toAnnotation(annotation) {
  if (annotation instanceof Annotation) return annotation
  const span = typeof annotation.span === 'string' ? Span.parse(annotation.span) : annotation.span
  return new Annotation({ ...annotation, span })
}

/**
 * Whether an item overlaps [start, end). A zero-length item sits on a fence, so it
 * belongs to the window starting there, or to the last window if it's at the very end.
 */
function overlaps(item, start, end, total) {
  if (item.start === item.end) {
    return item.start >= start && (item.start < end || (item.start === total && end === total))
  }
  return item.start < end && item.end > start
}

/**
 * Index items sorted by start as an implicit balanced interval tree: the
 * midpoint of each slice is its root, and maxEnds holds the greatest end in that
 * slice. One chromosome-long feature therefore doesn't slow down other queries.
 */
function buildIntervalIndex(items, total) {
  const maxEnds = new Float64Array(items.length)

  function build(low, high) {
    if (low >= high) return -Infinity
    const mid = (low + high) >> 1
    return (maxEnds[mid] = Math.max(items[mid].end, build(low, mid), build(mid + 1, high)))
  }
  build(0, items.length)

  return function forEachOverlapping(start, end, visit) {
    function search(low, high) {
      if (low >= high) return
      const mid = (low + high) >> 1
      if (maxEnds[mid] < start) return
      search(low, mid)
      if (items[mid].start > end) return
      if (overlaps(items[mid], start, end, total)) visit(items[mid])
      search(mid + 1, high)
    }
    search(0, items.length)
  }
}

/**
 * Create a GenomeSource backed by data already in memory.
 *
 * @param {Object} options
 * @param {number} [options.length] - Defaults to the sequence length
 * @param {boolean} [options.circular]
 * @param {Array} [options.annotations] - Annotation instances or plain objects
 * @param {string} [options.sequence] - When omitted, the source has no fetchSequence
 * @returns {GenomeSource}
 */
export function createInMemoryGenomeSource({ length, circular = false, annotations = [], sequence = null } = {}) {
  const total = length ?? sequence?.length
  if (!Number.isInteger(total) || total < 0) {
    throw new TypeError('Genome source requires a length or a sequence')
  }
  if (sequence !== null && sequence.length !== total) {
    throw new RangeError(`Genome source length ${total} does not match sequence length ${sequence.length}`)
  }

  const items = annotations.flatMap(input => {
    const annotation = toAnnotation(input)
    const stretches = getStretches(annotation.span, { length: total, circular })
    const width = stretches.reduce((sum, { start, end }) => sum + end - start, 0)
    return stretches.map(stretch => ({ annotation, width, ...stretch }))
  }).sort((a, b) => a.start - b.start || b.end - a.end)
  const forEachOverlapping = buildIntervalIndex(items, total)

  const source = {
    length: total,
    circular,

    async fetchAnnotations(start, end, { basesPerLine = 0 } = {}) {
      const minWidth = basesPerLine / MIN_FEATURE_FRACTION
      const binSize = Math.max(1, Math.floor(basesPerLine / BINS_PER_LINE))
      const visible = new Set()
      const bins = new Map()

      forEachOverlapping(start, end, item => {
        if (item.width >= minWidth) {
          visible.add(item.annotation)
        } else if (item.isStart && item.start >= start) {
          const binStart = Math.floor(Math.min(item.start, total - 1) / binSize) * binSize
          const bin = bins.get(binStart)
          if (bin) bin.count++
          else bins.set(binStart, { start: binStart, end: Math.min(binStart + binSize, total), count: 1 })
        }
      })

      return { annotations: [...visible], bins: [...bins.values()] }
    }
  }

  if (sequence !== null) {
    source.fetchSequence = async (start, end) => sequence.slice(start, end)
  }

  return source
}
