import { describe, it, expect, vi } from 'vitest'
import { effectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { useGenomeLoader } from './useGenomeLoader.js'

// Source whose requests are settled by hand, so ordering can be controlled.
function manualSource(length = 100000) {
  const calls = []
  return {
    length,
    calls,
    fetchAnnotations: vi.fn((start, end, options) => new Promise((resolve, reject) => {
      calls.push({ start, end, ...options, resolve, reject })
    }))
  }
}
const result = (...ids) => ({ annotations: ids.map(id => ({ id })), bins: [] })
const ids = loader => loader.annotations.value.map(a => a.id)
// 1000 bases per line x 2 lines = 2000-base tiles
const load = (source, options) => useGenomeLoader(source, { linesPerTile: 2, ...options })

describe('useGenomeLoader', () => {
  it('fetches the aligned tiles covering the window, clipped to the genome', () => {
    const source = manualSource(5000)
    load(source).setWindow(2500, 9999, 1000)
    expect(source.calls.map(c => [c.start, c.end, c.basesPerLine])).toEqual([[2000, 4000, 1000], [4000, 5000, 1000]])
  })

  it('merges tiles, listing an annotation that crosses them once', async () => {
    const source = manualSource()
    const loader = load(source)
    loader.setWindow(0, 4000, 1000)
    expect(loader.loading.value).toBe(true)
    source.calls[0].resolve({ annotations: [{ id: 'a' }, { id: 'x' }], bins: [{ start: 0, end: 10, count: 1 }] })
    source.calls[1].resolve({ annotations: [{ id: 'x' }, { id: 'b' }], bins: [{ start: 2000, end: 2010, count: 2 }] })
    await flushPromises()
    expect(ids(loader)).toEqual(['a', 'x', 'b'])
    expect(loader.bins.value.map(b => b.count)).toEqual([1, 2])
    expect(loader.loading.value).toBe(false)
  })

  it('does not refetch cached or in-flight tiles', async () => {
    const source = manualSource()
    const loader = load(source)
    loader.setWindow(0, 2000, 1000)
    loader.setWindow(0, 1500, 1000)
    source.calls[0].resolve(result('a'))
    await flushPromises()
    loader.setWindow(2000, 4000, 1000)
    loader.setWindow(0, 2000, 1000)
    expect(source.calls.filter(c => c.start === 0)).toHaveLength(1)
    expect(ids(loader)).toEqual(['a'])
  })

  it('aborts tiles that leave the window and ignores their late results', async () => {
    const source = manualSource()
    const loader = load(source)
    loader.setWindow(0, 2000, 1000)
    loader.setWindow(0, 5000, 5000)
    expect(source.calls[0].signal.aborted).toBe(true)
    source.calls[1].resolve(result('new'))
    source.calls[0].resolve(result('stale'))
    await flushPromises()
    expect(ids(loader)).toEqual(['new'])
  })

  it('reports a failure, keeps other tiles, and refetches only on retry', async () => {
    const source = manualSource()
    const loader = load(source)
    loader.setWindow(0, 4000, 1000)
    source.calls[0].resolve(result('a'))
    source.calls[1].reject(new Error('offline'))
    await flushPromises()
    expect(loader.error.value.message).toBe('offline')
    expect(loader.loading.value).toBe(false)
    expect(ids(loader)).toEqual(['a'])

    loader.setWindow(0, 4000, 1000)
    expect(source.calls).toHaveLength(2)
    loader.retry()
    expect(source.calls).toHaveLength(3)
    expect(loader.error.value).toBe(null)
    source.calls[2].resolve(result('b'))
    await flushPromises()
    expect(ids(loader)).toEqual(['a', 'b'])
  })

  it('reports a source that throws synchronously', async () => {
    const loader = load({ length: 5000, fetchAnnotations: () => { throw new Error('bad') } })
    loader.setWindow(0, 1000, 1000)
    await flushPromises()
    expect(loader.error.value.message).toBe('bad')
  })

  it('evicts the least recently used tiles but never visible ones', async () => {
    const source = manualSource()
    const loader = load(source, { maxTiles: 2 })
    const visit = async (start, end) => {
      loader.setWindow(start, end, 1000)
      source.calls.forEach(c => c.resolve(result(`t${c.start}`)))
      await flushPromises()
    }
    await visit(0, 6000)
    expect(ids(loader)).toEqual(['t0', 't2000', 't4000'])
    await visit(6000, 8000)
    const before = source.calls.length
    await visit(4000, 6000)
    expect(source.calls).toHaveLength(before)
    await visit(0, 2000)
    expect(source.calls).toHaveLength(before + 1)
  })

  it('aborts outstanding requests when its scope is disposed', () => {
    const source = manualSource()
    const scope = effectScope()
    scope.run(() => load(source).setWindow(0, 2000, 1000))
    scope.stop()
    expect(source.calls[0].signal.aborted).toBe(true)
  })
})
