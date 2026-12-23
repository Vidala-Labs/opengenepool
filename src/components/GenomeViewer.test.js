import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import GenomeViewer from './GenomeViewer.vue'
import { showAnnotations, hiddenTypes, __resetModuleState } from './AnnotationLayer.vue'
import { createInMemoryGenomeSource } from '../utils/genomeSource.js'
import { ANNOTATION_COLORS_STORAGE_KEY } from '../utils/annotationDrawing.js'
import { Annotation } from '../utils/annotation.js'
import { ezSpan } from '../../test/span-helpers.js'

const ann = (id, start, end, type = 'gene', caption = id) =>
  new Annotation({ id, type, caption, span: ezSpan(start, end) })

let wrapper
async function mountViewer(source, props = {}) {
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
