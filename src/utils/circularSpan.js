/**
 * The continuous stretches of a genome that a span covers, introns included:
 * normally just its bounds, or two if it crosses the origin of a circular genome.
 * The stretch where the feature starts comes first.
 *
 * GenBank writes such a feature as join(4901..5000,1..100). Minus-strand spans may
 * list their ranges in either order, so this goes by position instead: a crossing
 * feature has separate ranges touching both ends of the genome, and is split at the
 * widest gap between its ranges. An origin that falls inside an intron isn't detected.
 *
 * @param {Span} span
 * @param {{length: number, circular?: boolean}} genome
 * @returns {Array<{start: number, end: number, isStart: boolean, isEnd: boolean}>}
 *   isStart and isEnd tell whether the feature's own low and high ends are in the stretch
 */
export function getStretches(span, { length, circular = false }) {
  const { start, end } = span.bounds
  if (circular && start === 0 && end === length) {
    const gap = widestGap(span.ranges)
    if (gap) {
      return [
        { start: gap.end, end: length, isStart: true, isEnd: false },
        { start: 0, end: gap.start, isStart: false, isEnd: true }
      ]
    }
  }
  return [{ start, end, isStart: true, isEnd: true }]
}

function widestGap(ranges) {
  let widest = null
  let covered = 0
  for (const { start, end } of [...ranges].sort((a, b) => a.start - b.start)) {
    if (start - covered > (widest ? widest.end - widest.start : 0)) widest = { start: covered, end: start }
    covered = Math.max(covered, end)
  }
  return widest
}
