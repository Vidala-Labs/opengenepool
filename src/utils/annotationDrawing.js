import { ANNOTATION_COLORS } from './annotation.js'
import { getStorageItem, setStorageItem } from './safeStorage.js'

/** Drawing rules shared by the linear annotation views. */

export const ANNOTATION_COLORS_STORAGE_KEY = 'opengenepool-annotation-colors'

const CAPTION_CHAR_WIDTH = 7  // at 12px
const CAPTION_PADDING = 8

/**
 * Load annotation colors from localStorage, merged over the defaults so that types
 * added in later versions still get a color. Defaults are saved on first use (or if
 * the stored data is corrupted) so there is always a baseline to customize.
 */
export function loadAnnotationColors() {
  const stored = getStorageItem(ANNOTATION_COLORS_STORAGE_KEY)
  if (stored) {
    try {
      return { ...ANNOTATION_COLORS, ...JSON.parse(stored) }
    } catch {
      // Fall through and reset to the defaults
    }
  }
  setStorageItem(ANNOTATION_COLORS_STORAGE_KEY, JSON.stringify(ANNOTATION_COLORS))
  return { ...ANNOTATION_COLORS }
}

/** Whether a caption's estimated width fits in a shape, leaving room for its arrow point. */
export function captionFits(caption, width, { arrowWidth = 0, charWidth = CAPTION_CHAR_WIDTH } = {}) {
  if (!caption) return false
  return caption.length * charWidth <= width - CAPTION_PADDING - arrowWidth
}

/** Gradient stops that fade out the ends of an annotation whose position is uncertain. */
export function fadeStops(color, startIndefinite, endIndefinite) {
  let stops
  if (startIndefinite && endIndefinite) stops = [['0%', 0], ['20%', 0.7], ['80%', 0.7], ['100%', 0]]
  else if (startIndefinite) stops = [['0%', 0], ['30%', 0.7], ['100%', 0.7]]
  else stops = [['0%', 0.7], ['70%', 0.7], ['100%', 0]]
  return stops.map(([offset, opacity]) => ({ offset, color, opacity }))
}
