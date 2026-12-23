import { ref, shallowRef, onScopeDispose, getCurrentScope } from 'vue'

/**
 * Load the features of a GenomeSource for whichever window is on screen.
 *
 * Requests are made in line-aligned tiles, which are cached so that scrolling
 * back doesn't refetch. Tiles that leave the window before loading are aborted.
 * A failed tile is not refetched until retry() or until it leaves the window.
 *
 * @param {import('../utils/genomeSource.js').GenomeSource} source
 * @param {{linesPerTile?: number, maxTiles?: number}} [options]
 */
export function useGenomeLoader(source, { linesPerTile = 20, maxTiles = 64 } = {}) {
  const annotations = shallowRef([])
  const bins = shallowRef([])
  const loading = ref(false)
  const error = shallowRef(null)

  // Map order doubles as recency order: visible tiles are moved to the end.
  const tiles = new Map()
  let visibleKeys = []

  function publish() {
    const byId = new Map()
    const allBins = []
    let pending = false
    let failure = null

    for (const key of visibleKeys) {
      const tile = tiles.get(key)
      if (tile.status === 'loading') pending = true
      if (tile.status === 'error') failure ??= tile.error
      if (tile.status !== 'loaded') continue
      for (const annotation of tile.annotations) {
        if (!byId.has(annotation.id)) byId.set(annotation.id, annotation)
      }
      allBins.push(...tile.bins)
    }

    annotations.value = [...byId.values()]
    bins.value = allBins
    loading.value = pending
    error.value = failure
  }

  async function loadTile(key, start, end, basesPerLine) {
    const controller = new AbortController()
    const tile = { status: 'loading', controller, start, end, basesPerLine }
    tiles.set(key, tile)

    try {
      const result = await source.fetchAnnotations(start, end, { basesPerLine, signal: controller.signal })
      if (controller.signal.aborted) return
      tile.annotations = result.annotations ?? []
      tile.bins = result.bins ?? []
      tile.status = 'loaded'
    } catch (e) {
      if (controller.signal.aborted) return
      tile.error = e
      tile.status = 'error'
    }
    publish()
  }

  function dropUnneededTiles() {
    const visible = new Set(visibleKeys)
    for (const [key, tile] of tiles) {
      if (visible.has(key)) continue
      if (tile.status !== 'loaded') {
        tile.controller.abort()
        tiles.delete(key)
      }
    }
    for (const key of tiles.keys()) {
      if (tiles.size <= maxTiles) break
      if (!visible.has(key)) tiles.delete(key)
    }
  }

  /** Show the bases [start, end) at the given zoom, fetching what isn't cached. */
  function setWindow(start, end, basesPerLine) {
    const tileSize = basesPerLine * linesPerTile
    const clampedEnd = Math.min(end, source.length)
    visibleKeys = []

    for (let index = Math.floor(Math.max(0, start) / tileSize); index * tileSize < clampedEnd; index++) {
      const key = `${basesPerLine}:${index}`
      const cached = tiles.get(key)
      visibleKeys.push(key)
      if (cached) {
        tiles.delete(key)
        tiles.set(key, cached)
      } else {
        const tileStart = index * tileSize
        loadTile(key, tileStart, Math.min(tileStart + tileSize, source.length), basesPerLine)
      }
    }

    dropUnneededTiles()
    publish()
  }

  /** Refetch the visible tiles that failed. */
  function retry() {
    for (const key of visibleKeys) {
      const tile = tiles.get(key)
      if (tile.status === 'error') loadTile(key, tile.start, tile.end, tile.basesPerLine)
    }
    publish()
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      for (const tile of tiles.values()) tile.controller.abort()
      tiles.clear()
      visibleKeys = []
    })
  }

  return { annotations, bins, loading, error, setWindow, retry }
}
