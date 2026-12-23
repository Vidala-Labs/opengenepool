import { describe, it, expect, beforeEach } from 'vitest'
import { captionFits, fadeStops, loadAnnotationColors, ANNOTATION_COLORS_STORAGE_KEY } from './annotationDrawing.js'
import { ANNOTATION_COLORS } from './annotation.js'

describe('captionFits', () => {
  it('allows for padding and the arrow point', () => {
    // 4 characters at 7px, plus 8px padding
    expect(captionFits('gene', 36)).toBe(true)
    expect(captionFits('gene', 35)).toBe(false)
    expect(captionFits('gene', 43, { arrowWidth: 8 })).toBe(false)
    expect(captionFits('gene', 44, { arrowWidth: 8 })).toBe(true)
  })

  it('is false without a caption', () => {
    expect(captionFits('', 500)).toBe(false)
    expect(captionFits(undefined, 500)).toBe(false)
  })
})

describe('fadeStops', () => {
  const opacities = stops => stops.map(s => [s.offset, s.opacity])

  it('fades whichever ends are uncertain', () => {
    expect(opacities(fadeStops('red', true, false))).toEqual([['0%', 0], ['30%', 0.7], ['100%', 0.7]])
    expect(opacities(fadeStops('red', false, true))).toEqual([['0%', 0.7], ['70%', 0.7], ['100%', 0]])
    expect(opacities(fadeStops('red', true, true))).toEqual([['0%', 0], ['20%', 0.7], ['80%', 0.7], ['100%', 0]])
    expect(fadeStops('red', true, false).every(s => s.color === 'red')).toBe(true)
  })
})

describe('loadAnnotationColors', () => {
  beforeEach(() => localStorage.removeItem(ANNOTATION_COLORS_STORAGE_KEY))

  it('merges saved colors over the defaults, and saves defaults on first use', () => {
    expect(loadAnnotationColors()).toEqual(ANNOTATION_COLORS)
    expect(JSON.parse(localStorage.getItem(ANNOTATION_COLORS_STORAGE_KEY))).toEqual(ANNOTATION_COLORS)
    localStorage.setItem(ANNOTATION_COLORS_STORAGE_KEY, JSON.stringify({ gene: '#123456' }))
    expect(loadAnnotationColors()).toEqual({ ...ANNOTATION_COLORS, gene: '#123456' })
  })

  it('recovers from corrupted data', () => {
    localStorage.setItem(ANNOTATION_COLORS_STORAGE_KEY, '{nope')
    expect(loadAnnotationColors()).toEqual(ANNOTATION_COLORS)
  })
})
