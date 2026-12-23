import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import GenomeViewer from './GenomeViewer.vue'
import { showAnnotations, hiddenTypes, __resetModuleState } from './AnnotationLayer.vue'
import { createInMemoryGenomeSource } from '../utils/genomeSource.js'
import { ANNOTATION_COLORS_STORAGE_KEY } from '../utils/annotationDrawing.js'
import { Annotation } from '../utils/annotation.js'
import { reverseComplement } from '../utils/dna.js'
import { translateCodingRegion } from '../utils/translation.js'
import { ezSpan, Span, Range } from '../../test/span-helpers.js'

const ann = (id, start, end, type = 'gene', caption = id) =>
  new Annotation({ id, type, caption, span: ezSpan(start, end) })

let wrapper
async function mountViewer(source, props = {}) {
  wrapper?.unmount()
  wrapper = mount(GenomeViewer, { props: { source, ...props }, attachTo: document.body })
  await flushPromises()
  return wrapper
}
const lineIndexes = () => wrapper.findAll('.genome-line').map(l => Number(l.attributes('data-line')))
const featureIds = () => wrapper.findAll('.genome-feature').map(f => f.attributes('data-annotation-id'))

beforeEach(() => __resetModuleState())
afterEach(() => wrapper?.unmount())

describe('GenomeViewer', () => {
  it('renders only a screenful of a 100 Mb genome', async () => {
    await mountViewer(createInMemoryGenomeSource({ length: 100000000 }), { initialZoom: 1000 })
    expect(lineIndexes()[0]).toBe(0)
    expect(lineIndexes().length).toBeLessThan(30)
    expect(parseFloat(wrapper.find('.genome-spacer').element.style.height)).toBeGreaterThan(5000000)
  })

  it('starts zoomed out to the closest offered level', async () => {
    await mountViewer(createInMemoryGenomeSource({ length: 5000000 }), { initialZoom: 90000 })
    expect(wrapper.vm.basesPerLine).toBe(100000)
  })

  it('draws the features of the lines scrolled to', async () => {
    await mountViewer(createInMemoryGenomeSource({
      length: 10000000, annotations: [ann('first', 100, 900), ann('far', 5000100, 5000900)]
    }), { initialZoom: 1000 })
    expect(featureIds()).toEqual(['first'])
    wrapper.vm.scrollToPosition(5000500)
    await flushPromises()
    expect(lineIndexes()).toContain(5000)
    expect(featureIds()).toEqual(['far'])
  })

  it('keeps the same place when zooming', async () => {
    await mountViewer(createInMemoryGenomeSource({ length: 10000000 }), { initialZoom: 1000 })
    wrapper.vm.scrollToPosition(5000500)
    await flushPromises()
    await wrapper.find('.zoom-control select').setValue('10000')
    await flushPromises()
    expect(lineIndexes()).toContain(500)
    expect(lineIndexes()).not.toContain(0)
  })

  it('ignores zoom levels it does not offer', async () => {
    await mountViewer(createInMemoryGenomeSource({ length: 10000000 }), { initialZoom: 1000 })
    for (const bad of [0, -5, NaN, 1234]) wrapper.vm.setZoom(bad)
    expect(wrapper.vm.basesPerLine).toBe(1000)
  })

  it('goes to a 1-based position typed with separators, and rejects bad input', async () => {
    await mountViewer(createInMemoryGenomeSource({ length: 10000000 }), { initialZoom: 1000 })
    const input = wrapper.find('.goto-input')
    await input.setValue('5,000,001')
    await wrapper.find('.goto-form').trigger('submit')
    await flushPromises()
    expect(lineIndexes()).toContain(5000)
    expect(wrapper.find('.position-marker').exists()).toBe(true)

    for (const bad of ['0', '10000001', 'abc', '']) {
      await input.setValue(bad)
      await wrapper.find('.goto-form').trigger('submit')
      expect(input.attributes('aria-invalid')).toBe('true')
    }
    expect(lineIndexes()).toContain(5000)
  })

  it('shows gene parts when zoomed in and only the gene when zoomed out', async () => {
    const parts = [ann('g', 0, 60000), ann('m', 0, 60000, 'mRNA'), ann('c', 100, 50000, 'CDS')]
    await mountViewer(createInMemoryGenomeSource({ length: 1000000, annotations: parts }), { initialZoom: 1000 })
    expect(new Set(featureIds())).toEqual(new Set(['g', 'm', 'c']))
    await wrapper.find('.zoom-control select').setValue('100000')
    await flushPromises()
    expect(featureIds()).toEqual(['g'])
  })

  it('shows summaries, and a count for features that do not fit', async () => {
    const stacked = Array.from({ length: 6 }, (_, i) => ann(`s${i}`, 0, 50000, 'misc_feature'))
    await mountViewer(createInMemoryGenomeSource({
      length: 1000000, annotations: [...stacked, ann('tiny', 200000, 200010)]
    }), { initialZoom: 100000 })
    expect(featureIds()).toHaveLength(4)
    expect(wrapper.find('.more-features').text()).toContain('+2')
    expect(wrapper.findAll('.density-bin')).toHaveLength(1)
  })

  it('emits annotation-click', async () => {
    const gene = ann('g', 100, 900)
    await mountViewer(createInMemoryGenomeSource({ length: 10000, annotations: [gene] }), { initialZoom: 1000 })
    await wrapper.find('.genome-feature').trigger('click')
    expect(wrapper.emitted('annotation-click')[0][0].annotation).toBe(gene)
  })

  it('respects the shared annotation visibility settings', async () => {
    await mountViewer(createInMemoryGenomeSource({
      length: 10000, annotations: [ann('g', 100, 900), ann('p', 100, 200, 'promoter')]
    }), { initialZoom: 1000 })
    hiddenTypes.value = new Set(['promoter'])
    await flushPromises()
    expect(featureIds()).toEqual(['g'])
    showAnnotations.value = false
    await flushPromises()
    expect(featureIds()).toEqual([])
  })

  it('uses the annotation colors saved by the other editors', async () => {
    localStorage.setItem(ANNOTATION_COLORS_STORAGE_KEY, JSON.stringify({ gene: '#123456' }))
    await mountViewer(createInMemoryGenomeSource({ length: 10000, annotations: [ann('g', 100, 900)] }), { initialZoom: 1000 })
    expect(wrapper.find('.genome-feature path').attributes('fill')).toBe('#123456')
    localStorage.removeItem(ANNOTATION_COLORS_STORAGE_KEY)
  })

  it('fades uncertain ends', async () => {
    const annotations = [
      new Annotation({ id: 'open', type: 'gene', span: ezSpan(100, 500, 1, true, false) }),
      ann('closed', 600, 900)
    ]
    await mountViewer(createInMemoryGenomeSource({ length: 10000, annotations }), { initialZoom: 1000 })
    const fill = id => wrapper.find(`[data-annotation-id="${id}"] path`).attributes('fill')
    const gradientId = fill('open').match(/^url\(#(.+)\)$/)[1]
    expect(wrapper.find(`[id="${gradientId}"]`).exists()).toBe(true)
    expect(fill('closed')).not.toContain('url')
  })

  it('reports a failed load and recovers on retry', async () => {
    const fetchAnnotations = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ annotations: [ann('g', 100, 900)], bins: [] })
    await mountViewer({ length: 10000, fetchAnnotations }, { initialZoom: 1000 })
    expect(wrapper.find('.genome-status').text()).toContain('offline')
    await wrapper.find('.retry-button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.genome-status').exists()).toBe(false)
    expect(featureIds()).toEqual(['g'])
  })

  describe('selection', () => {
    const SEQUENCE = 'ATCGGCTTAA'.repeat(1000)
    const LEFT = 100  // left margin
    let copied

    // Happy DOM has no layout: the svg sits at 0,0 and 650px holds a 1000-base line
    const at = (position, line = 0) => ({ clientX: LEFT + position * 0.65, clientY: line * 90 + 10, button: 0 })
    const ranges = () => wrapper.vm.selection.domain.value?.ranges.map(r => [r.start, r.end, r.orientation]) ?? []
    const key = (k, options = { ctrlKey: true }) => wrapper.find('.genome-container').trigger('keydown', { key: k, ...options })
    async function drag(from, to, options = {}) {
      await wrapper.find('.genome-svg').trigger('mousedown', { ...from, ...options })
      window.dispatchEvent(new MouseEvent('mousemove', to))
      window.dispatchEvent(new MouseEvent('mouseup', to))
      await flushPromises()
    }
    async function mountWith(annotations = [], source = {}, props = {}) {
      copied = []
      await mountViewer(
        { ...createInMemoryGenomeSource({ sequence: SEQUENCE, annotations }), ...source },
        { initialZoom: 1000, clipboardBackend: { copy: ({ text }) => { copied.push(text) } }, ...props }
      )
    }

    it('selects by dragging, across lines and in either direction', async () => {
      await mountWith()
      await drag(at(100), at(200, 2))
      expect(ranges()).toEqual([[100, 2200, 1]])
      expect(wrapper.findAll('.selection')).toHaveLength(1)
      expect(wrapper.find('.selection-summary').text()).toContain('101..2,200')
      expect(wrapper.find('.selection-summary').text()).toContain('2,100 bp')
      await drag(at(500), at(300))
      expect(ranges()).toEqual([[300, 500, -1]])
      expect(wrapper.emitted('select').at(-1)[0].ranges).toHaveLength(1)
    })

    it('adds with ctrl, extends with shift, and clears on a plain click', async () => {
      await mountWith()
      await drag(at(100), at(200))
      await drag(at(400), at(500), { ctrlKey: true })
      expect(ranges()).toHaveLength(2)
      await drag(at(700), at(700), { shiftKey: true })
      expect(ranges()).toEqual([[100, 200, 1], [400, 700, 1]])
      await drag(at(800), at(800))
      expect(ranges()).toEqual([])
    })

    it('selects a feature with one range per exon when it is clicked', async () => {
      await mountWith([new Annotation({ id: 'g', type: 'gene', span: new Span([new Range(100, 200, -1), new Range(300, 400, -1)]) })])
      await wrapper.find('.genome-feature').trigger('click')
      expect(ranges()).toEqual([[100, 200, -1], [300, 400, -1]])
    })

    it('handles a feature that crosses the origin of a circular genome', async () => {
      const wrapped = new Annotation({ id: 'w', type: 'gene', span: new Span([new Range(9900, 10000, -1), new Range(0, 100, -1)]) })
      await mountWith([], createInMemoryGenomeSource({ sequence: SEQUENCE, circular: true, annotations: [wrapped] }))
      const linesWithFeature = wrapper.findAll('.genome-line').filter(l => l.find('.genome-feature').exists())
      expect(linesWithFeature.map(l => l.attributes('data-line'))).toEqual(['0', '9'])
      expect(wrapper.find('.intron').exists()).toBe(false)

      await wrapper.find('.genome-feature').trigger('click')
      expect(ranges()).toEqual([[9900, 10000, -1], [0, 100, -1]])
      await key('c')
      await flushPromises()
      expect(copied).toEqual([reverseComplement(SEQUENCE.slice(9900) + SEQUENCE.slice(0, 100))])

      // Extending adds the feature, rather than everything between its two pieces
      await drag(at(300), at(400))
      await wrapper.find('.genome-feature path').trigger('mousedown', { ...at(50), shiftKey: true })
      window.dispatchEvent(new MouseEvent('mouseup', at(50)))
      await wrapper.find('.genome-feature').trigger('click', { shiftKey: true })
      expect(ranges().reduce((sum, [start, end]) => sum + end - start, 0)).toBe(300)
    })

    it('draws one outline for a selection far longer than the screen', async () => {
      await mountViewer(createInMemoryGenomeSource({ length: 100000000 }), { initialZoom: 1000 })
      await wrapper.find('.goto-input').setValue('1..50,000,000')
      await wrapper.find('.goto-form').trigger('submit')
      expect(ranges()).toEqual([[0, 50000000, 1]])
      expect(wrapper.findAll('.selection')).toHaveLength(1)
      await key('Escape', {})
      expect(ranges()).toEqual([])
    })

    it('does not offer to select the whole sequence', async () => {
      await mountWith()
      await key('a')
      expect(ranges()).toEqual([])
      await wrapper.find('.genome-svg').trigger('contextmenu', at(150))
      expect(wrapper.find('.context-menu').exists()).toBe(false)
      await drag(at(100), at(200))
      await wrapper.find('.genome-svg').trigger('contextmenu', at(150))
      expect(wrapper.find('.context-menu').text()).not.toContain('Select all')
    })

    it('copies the selection in coding order', async () => {
      await mountWith()
      await drag(at(110), at(100))
      await key('c')
      await flushPromises()
      expect(copied).toEqual([reverseComplement(SEQUENCE.slice(100, 110))])
      expect(wrapper.find('.selection-summary').text()).toContain('Copied')
    })

    it('drops the copied message once something else is selected', async () => {
      await mountWith()
      await drag(at(100), at(110))
      await key('c')
      await flushPromises()
      expect(wrapper.find('.selection-summary').text()).toContain('Copied')
      await drag(at(300), at(400))
      expect(wrapper.find('.selection-summary').text()).not.toContain('Copied')
    })

    it('explains why a copy failed', async () => {
      await mountWith([], {}, { maxCopyLength: 50 })
      await drag(at(100), at(200))
      await key('c')
      await flushPromises()
      expect(copied).toEqual([])
      expect(wrapper.find('.selection-summary').text()).toContain('limit')

      await mountWith([], { fetchSequence: async () => { throw new Error('offline') } })
      await drag(at(100), at(200))
      await key('c')
      await flushPromises()
      expect(wrapper.find('.selection-summary').text()).toContain('offline')
    })

    it('finishes a slow copy after the selection changes, unless a newer copy replaces it', async () => {
      const pending = []
      await mountWith([], { fetchSequence: () => new Promise(r => pending.push(r)) })
      await drag(at(100), at(110))
      await key('c')
      await drag(at(300), at(305))
      pending[0]('A'.repeat(10))
      await flushPromises()
      expect(copied).toEqual(['A'.repeat(10)])

      await key('c')
      await drag(at(500), at(520))
      await key('c')
      pending[2]('G'.repeat(20))
      pending[1]('TTTTT')
      await flushPromises()
      expect(copied).toEqual(['A'.repeat(10), 'G'.repeat(20)])
      expect(wrapper.find('.selection-summary').text()).toContain('Copied 20 bp')
    })

    it('offers copy in the context menu only when the source has bases', async () => {
      await mountWith()
      await drag(at(100), at(200))
      await wrapper.find('.genome-svg').trigger('contextmenu', at(150))
      expect(wrapper.find('.context-menu').text()).toContain('Copy selection')
      expect(wrapper.find('.context-menu').text()).toContain('Flip strand')
      expect(wrapper.find('.context-menu').text()).not.toContain('Delete')

      await mountWith([], { fetchSequence: undefined })
      await drag(at(100), at(200))
      await wrapper.find('.genome-svg').trigger('contextmenu', at(150))
      expect(wrapper.find('.context-menu').text()).not.toContain('Copy')
      expect(wrapper.find('.context-menu').text()).toContain('Select none')
    })

    describe('translation', () => {
      const cds = (id, ranges, attributes = {}, type = 'CDS') => new Annotation({
        id, type, caption: id, attributes, span: new Span(ranges.map(r => new Range(...r)))
      })
      const openMenu = id => wrapper.find(`[data-annotation-id="${id}"]`).trigger('contextmenu', at(150))
      const menuItem = label => wrapper.findAll('.context-menu *').find(e => e.element.children.length === 0 && e.text() === label)

      it('copies the protein of a spliced minus-strand coding region', async () => {
        await mountWith([cds('c', [[100, 200, -1], [300, 401, -1]])])
        await openMenu('c')
        await menuItem('Copy translation').trigger('click')
        await flushPromises()
        const coding = reverseComplement(SEQUENCE.slice(300, 401)) + reverseComplement(SEQUENCE.slice(100, 200))
        expect(copied).toEqual([translateCodingRegion(coding)])
        expect(copied[0]).toHaveLength(67)
        expect(wrapper.find('.selection-summary').text()).toContain('Copied translation of c (67 aa)')
      })

      it('copies the protein of a coding region on both strands, in the listed order', async () => {
        await mountWith([cds('mixed', [[300, 400, -1], [100, 200, 1]])])
        await openMenu('mixed')
        await menuItem('Copy translation').trigger('click')
        await flushPromises()
        expect(copied).toEqual([translateCodingRegion(reverseComplement(SEQUENCE.slice(300, 400)) + SEQUENCE.slice(100, 200))])
      })

      it('is offered only for coding regions with bases to read', async () => {
        await mountWith([cds('gene', [[100, 200, 1]], {}, 'gene')])
        await openMenu('gene')
        expect(menuItem('Copy translation')).toBeUndefined()
        await mountWith([cds('c', [[100, 200, 1]])], { fetchSequence: undefined })
        await openMenu('c')
        expect(menuItem('Copy translation')).toBeUndefined()
      })

      it('explains why it cannot translate', async () => {
        await mountWith([cds('c', [[100, 200, 1]], { transl_table: '12' })])
        await openMenu('c')
        await menuItem('Copy translation').trigger('click')
        await flushPromises()
        expect(copied).toEqual([])
        expect(wrapper.find('.selection-summary .failed').text()).toContain('genetic code 12')
      })
    })

    it('finds the range under the pointer by base, not by nearest boundary', async () => {
      await mountWith()
      await wrapper.find('.goto-input').setValue('101..200')
      await wrapper.find('.goto-form').trigger('submit')
      const hasRangeItems = async position => {
        await wrapper.find('.genome-svg').trigger('contextmenu', at(position))
        return wrapper.find('.context-menu').text().includes('Flip strand')
      }
      // Fence 100 to fence 200 covers bases 100 to 199
      expect(await hasRangeItems(99.7)).toBe(false)
      expect(await hasRangeItems(100.3)).toBe(true)
      expect(await hasRangeItems(199.7)).toBe(true)
      expect(await hasRangeItems(200.3)).toBe(false)
    })

    it('selects a typed range exactly', async () => {
      await mountWith()
      await wrapper.find('.goto-input').setValue('1,001..2,000')
      await wrapper.find('.goto-form').trigger('submit')
      expect(ranges()).toEqual([[1000, 2000, 1]])
      await wrapper.find('.goto-input').setValue('300..200')
      await wrapper.find('.goto-form').trigger('submit')
      expect(wrapper.find('.goto-input').attributes('aria-invalid')).toBe('true')
    })
  })

  it('starts over when given a different source', async () => {
    await mountViewer(createInMemoryGenomeSource({ length: 10000000 }), { initialZoom: 1000 })
    wrapper.vm.scrollToPosition(5000000)
    await flushPromises()
    await wrapper.setProps({ source: createInMemoryGenomeSource({ length: 20000, annotations: [ann('n', 100, 900)] }) })
    await flushPromises()
    expect(lineIndexes()[0]).toBe(0)
    expect(featureIds()).toEqual(['n'])
  })
})
