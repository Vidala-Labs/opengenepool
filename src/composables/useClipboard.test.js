import { describe, it, expect, vi, afterEach } from 'vitest'
import { ref } from 'vue'
import { useClipboard } from './useClipboard.js'

afterEach(() => vi.unstubAllGlobals())

function stubClipboard({ withItems }) {
  const clipboard = { writeText: vi.fn().mockResolvedValue(), write: vi.fn(async ([item]) => { await item.data['text/plain'] }) }
  vi.stubGlobal('navigator', { clipboard })
  vi.stubGlobal('ClipboardItem', withItems ? class { constructor(data) { this.data = data } } : undefined)
  return clipboard
}

describe('copyPending', () => {
  it('starts the clipboard write before the text is ready, while the browser still allows it', async () => {
    const clipboard = stubClipboard({ withItems: true })
    let resolve
    const done = useClipboard(ref(null)).copyPending(new Promise(r => { resolve = r }))
    expect(clipboard.write).toHaveBeenCalledTimes(1)
    resolve('ATCG')
    await done
    const blob = await clipboard.write.mock.calls[0][0][0].data['text/plain']
    expect(await blob.text()).toBe('ATCG')
  })

  it('falls back to writeText where ClipboardItem is missing', async () => {
    const clipboard = stubClipboard({ withItems: false })
    await useClipboard(ref(null)).copyPending(Promise.resolve('ATCG'))
    expect(clipboard.writeText).toHaveBeenCalledWith('ATCG')
  })

  it('uses the backend when there is one', async () => {
    const clipboard = stubClipboard({ withItems: true })
    const copy = vi.fn()
    await useClipboard(ref({ copy })).copyPending(Promise.resolve('ATCG'), { selection: 's' })
    expect(copy).toHaveBeenCalledWith({ text: 'ATCG', selection: 's' })
    expect(clipboard.write).not.toHaveBeenCalled()
  })

  it.each([true, false])('reports the original error if the text fails (ClipboardItem: %s)', async withItems => {
    stubClipboard({ withItems })
    await expect(useClipboard(ref(null)).copyPending(Promise.reject(new Error('offline')))).rejects.toThrow('offline')
  })
})
