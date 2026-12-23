import { describe, it, expect } from 'vitest'
import { getStretches } from './circularSpan.js'
import { Span, Range, Orientation } from './dna.js'

const span = (ranges, orientation = Orientation.PLUS) => new Span(ranges.map(([s, e]) => new Range(s, e, orientation)))
const circular = { length: 5000, circular: true }
const whole = (start, end) => [{ start, end, isStart: true, isEnd: true }]
const crossing = (start, end) => [
  { start, end: 5000, isStart: true, isEnd: false },
  { start: 0, end, isStart: false, isEnd: true }
]

describe('getStretches', () => {
  it('splits a feature that crosses the origin, however its ranges are ordered', () => {
    expect(getStretches(span([[4900, 5000], [0, 100]]), circular)).toEqual(crossing(4900, 100))
    expect(getStretches(span([[0, 100], [4900, 5000]], Orientation.MINUS), circular)).toEqual(crossing(4900, 100))
  })

  it('keeps exons on their own side of the origin', () => {
    expect(getStretches(span([[4000, 4100], [4900, 5000], [0, 100], [300, 400]]), circular)).toEqual(crossing(4000, 400))
  })

  it('leaves other features whole', () => {
    expect(getStretches(span([[100, 200], [4000, 4100]]), circular)).toEqual(whole(100, 4100))
    expect(getStretches(span([[0, 100], [4000, 4100]]), circular)).toEqual(whole(0, 4100))
    expect(getStretches(span([[0, 5000]]), circular)).toEqual(whole(0, 5000))
    expect(getStretches(span([[0, 3000], [2000, 5000]]), circular)).toEqual(whole(0, 5000))
  })

  it('never splits on a linear genome', () => {
    expect(getStretches(span([[0, 100], [4900, 5000]]), { length: 5000 })).toEqual(whole(0, 5000))
  })
})
