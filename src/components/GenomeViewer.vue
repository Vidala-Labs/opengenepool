<script setup>
import { ref, shallowRef, computed, watch, provide, effectScope, nextTick, onMounted, onUnmounted } from 'vue'
import { useGenomeLoader } from '../composables/useGenomeLoader.js'
import { useSelection } from '../composables/useSelection.js'
import { useClipboard } from '../composables/useClipboard.js'
import { useContextMenu, normalizeMenuItems } from '../composables/useContextMenu.js'
import { getStretches } from '../utils/circularSpan.js'
import { fetchSpanSequence } from '../utils/spanSequence.js'
import { translateCodingRegion } from '../utils/translation.js'
import { getGenomeZooms, collapseGeneParts, layoutGenomeLines } from '../utils/genomeLayout.js'
import { generateArrowPath } from '../composables/useAnnotations.js'
import { isAnnotationHidden } from '../utils/annotation.js'
import { captionFits, fadeStops, loadAnnotationColors } from '../utils/annotationDrawing.js'
import { Range, Orientation } from '../utils/dna.js'
import {
  showAnnotations, hiddenTypes, showHiddenAnnotations, moduleConfigItems,
  setAnnotationTypesForSource, removeAnnotationTypeSource
} from './AnnotationLayer.vue'
import ContextMenu from './ContextMenu.vue'
import SelectionLayer from './SelectionLayer.vue'
import Toolbar from './Toolbar.vue'

/**
 * Read-only feature map for chromosome-scale sequences. Bases are never drawn,
 * and only the features near the visible lines are requested from the source.
 */
const props = defineProps({
  /** GenomeSource to display (see utils/genomeSource.js) */
  source: {
    type: Object,
    required: true
  },
  /** Bases per line to start at; the closest available level is used */
  initialZoom: {
    type: Number,
    default: 100000
  },
  /** Backend for clipboard operations, as for SequenceEditor */
  clipboardBackend: {
    type: Object,
    default: null
  },
  /** Longest selection, in bases, that can be copied */
  maxCopyLength: {
    type: Number,
    default: 1000000
  }
})

const emit = defineEmits(['annotation-click', 'select'])

const LEFT_MARGIN = 100
const RIGHT_MARGIN = 50
const TOP_MARGIN = 12
const MAX_ROWS = 4
const ROW_HEIGHT = 16
const FEATURE_HEIGHT = 13
const BAR_HEIGHT = 10
const LINE_HEIGHT = MAX_ROWS * ROW_HEIGHT + BAR_HEIGHT + 16
const BAR_Y = MAX_ROWS * ROW_HEIGHT
const CONTENT_HEIGHT = BAR_Y + BAR_HEIGHT
const OVERSCAN_LINES = 3
const DRAG_THRESHOLD = 3
const ARROW_WIDTH = 5
const ARROW_EDGE = 1.5
const MIN_FADE_WIDTH = 8
const CAPTION_CHAR_WIDTH = 6.5
// From this many bases per line, a gene's mRNA and CDS are not drawn separately
const COLLAPSE_GENES_FROM = 50000
const HELP_TEXT = 'Scroll to move along the genome, and use Zoom to change the bases shown per line. Darker areas of the grey bar contain features too small to draw.'

const container = ref(null)
const viewportWidth = ref(800)
const viewportHeight = ref(600)
const scrollTop = ref(0)
const basesPerLine = ref(1)
const configPanelOpen = ref(false)
const gotoText = ref('')
const gotoInvalid = ref(false)
const markedPosition = ref(null)

const length = computed(() => props.source.length)
const circular = computed(() => props.source.circular === true)
const zooms = computed(() => getGenomeZooms(length.value, LINE_HEIGHT))
const lineCount = computed(() => Math.ceil(length.value / basesPerLine.value))
const lineWidth = computed(() => Math.max(100, viewportWidth.value - LEFT_MARGIN - RIGHT_MARGIN))
const pixelsPerBase = computed(() => lineWidth.value / basesPerLine.value)
const totalHeight = computed(() => TOP_MARGIN + lineCount.value * LINE_HEIGHT)

const firstLine = computed(() =>
  Math.max(0, Math.floor((scrollTop.value - TOP_MARGIN) / LINE_HEIGHT) - OVERSCAN_LINES))
const lastLine = computed(() =>
  Math.min(lineCount.value - 1, Math.floor((scrollTop.value + viewportHeight.value) / LINE_HEIGHT) + OVERSCAN_LINES))

// --- Selection ---

// SelectionLayer and useSelection expect the editor's state and graphics; these
// supply the parts they use. Y positions are relative to the svg, which only covers
// the lines near the viewport, so lines beyond it are held just out of sight.
const editorState = {
  sequenceLength: length,
  lineCount,
  zoomLevel: basesPerLine,
  settings: ref({ linetopmargin: 0 }),
  lineToPosition: (line, linePosition) => Math.min(line * basesPerLine.value + linePosition, length.value)
}
const graphics = {
  metrics: computed(() => ({ lmargin: LEFT_MARGIN, charWidth: pixelsPerBase.value, lineWidth: lineWidth.value })),
  lineHeight: ref(CONTENT_HEIGHT),
  lineExtraHeight: ref(new Map()),
  getLineY(line) {
    const nearest = Math.max(firstLine.value - 1, Math.min(line, lastLine.value + 1))
    return (nearest - firstLine.value) * LINE_HEIGHT
  },
  pixelToLineIndex: y => Math.max(0, Math.min(firstLine.value + Math.floor(y / LINE_HEIGHT), lineCount.value - 1)),
  pixelToLinePosition: x => Math.round(Math.max(0, Math.min((x - LEFT_MARGIN) / pixelsPerBase.value, basesPerLine.value)))
}
const selection = useSelection(editorState, graphics)
const contextMenu = useContextMenu()

provide('editorState', editorState)
provide('graphics', graphics)
provide('selection', selection)
provide('contextMenu', contextMenu)
provide('selectionMenuActions', {
  onCopy: () => copySelection(),
  onSelectNone: () => selection.unselect(),
  onFlip: index => selection.flip(index),
  onSetOrientation: (index, orientation) => selection.setOrientation(index, orientation),
  onDeleteRange: index => selection.deleteRange(index),
  onMoveRange: (from, to) => selection.moveRange(from, to)
})

const svg = ref(null)
const menu = ref({ visible: false, x: 0, y: 0, items: [] })
let press = null  // The mouse press in progress: { event, position, dragging }
let suppressClick = false

const selectedRanges = computed(() => (selection.domain.value?.ranges ?? []).filter(r => r.end > r.start))
const canCopy = computed(() => typeof props.source.fetchSequence === 'function')

function positionAt(event) {
  const { left, top } = svg.value.getBoundingClientRect()
  return editorState.lineToPosition(
    graphics.pixelToLineIndex(event.clientY - top),
    graphics.pixelToLinePosition(event.clientX - left)
  )
}

// positionAt gives the nearest fence; this is the base the pointer is on
function baseAt(event) {
  const { left, top } = svg.value.getBoundingClientRect()
  const line = graphics.pixelToLineIndex(event.clientY - top)
  return line * basesPerLine.value + Math.floor((event.clientX - left - LEFT_MARGIN) / pixelsPerBase.value)
}

function emitSelect() {
  emit('select', { ranges: selectedRanges.value })
}

// A drag selects from anywhere, including on top of a feature; a press without
// movement is a click
function handleMouseDown(event) {
  if (event.button !== 0) return
  event.preventDefault()
  container.value.focus({ preventScroll: true })
  suppressClick = false
  press = { event, position: positionAt(event), dragging: false }
  window.addEventListener('mousemove', handleMouseMove)
  window.addEventListener('mouseup', handleMouseUp)
}

function handleMouseMove(event) {
  if (!press.dragging) {
    const moved = Math.hypot(event.clientX - press.event.clientX, event.clientY - press.event.clientY)
    if (moved < DRAG_THRESHOLD) return
    press.dragging = true
    selection.startSelection(press.position, press.event.ctrlKey || press.event.metaKey)
  }
  selection.updateSelection(positionAt(event))
}

function stopPress() {
  press = null
  window.removeEventListener('mousemove', handleMouseMove)
  window.removeEventListener('mouseup', handleMouseUp)
}

function handleMouseUp() {
  const { event, position, dragging } = press
  stopPress()
  if (dragging) {
    selection.endSelection()
    suppressClick = true
  } else if (event.target.closest?.('.genome-feature')) {
    return  // handleFeatureClick follows
  } else if (event.shiftKey) {
    selection.extendToPosition(position)
  } else if (!(event.ctrlKey || event.metaKey)) {
    selection.unselect()
  }
  emitSelect()
}

function handleFeatureClick(event, annotation) {
  if (suppressClick) return
  const crossesOrigin = getStretches(annotation.span, { length: length.value, circular: circular.value }).length > 1
  if (event.shiftKey && selection.isSelected.value && !crossesOrigin) {
    selection.extendToSpan(annotation.span)
  } else if (event.shiftKey || event.ctrlKey || event.metaKey) {
    selection.extendSelection(annotation.span)
  } else {
    selection.select(annotation.span)
  }
  emit('annotation-click', { event, annotation })
  emitSelect()
}

function handleKeyDown(event) {
  if ((event.ctrlKey || event.metaKey) && event.key === 'c' && selectedRanges.value.length > 0) {
    event.preventDefault()
    copySelection()
  } else if (event.key === 'Escape') {
    selection.unselect()
    emitSelect()
  }
}

function handleContextMenu(event, { layerTarget = null, annotation = null } = {}) {
  const base = baseAt(event)
  const rangeIndex = (selection.domain.value?.ranges ?? []).findIndex(r => r.start <= base && base < r.end)
  const target = layerTarget ?? (rangeIndex >= 0 ? { layer: 'selection', rangeIndex } : null)
  const items = contextMenu.buildMenu({ selection, readonly: true, targets: target ? [target] : [] })
    .filter(item => canCopy.value || item.id !== 'copy-selection')
  if (annotation && canTranslate(annotation)) {
    items.push({ separator: true }, { id: 'copy-translation', label: 'Copy translation', action: () => copyTranslation(annotation) })
  }
  if (items.length === 0) return
  menu.value = { visible: true, x: event.clientX, y: event.clientY, items: normalizeMenuItems(items) }
}

const selectionSummary = computed(() => {
  const ranges = selectedRanges.value
  if (ranges.length === 0) return ''
  const total = ranges.reduce((sum, r) => sum + r.length, 0)
  const place = ranges.length > 2
    ? `${ranges.length} ranges`
    : ranges.map(r => `${(r.start + 1).toLocaleString()}..${r.end.toLocaleString()}`).join(', ')
  return `${place} (${total.toLocaleString()} bp)`
})

// --- Copying ---

const { copyPending } = useClipboard(computed(() => props.clipboardBackend))
const copyStatus = ref(null)  // { text, failed, pending }
let latestCopy = 0

// A finished copy's message describes the selection it was made from
watch(selectionSummary, () => {
  if (!copyStatus.value?.pending) copyStatus.value = null
})

/** Copy the bases of some ranges, or what `convert` makes of them. */
async function copyRanges(ranges, { convert = bases => bases, describeCopy, payload }) {
  const copyId = ++latestCopy
  const bases = ranges.reduce((sum, r) => sum + r.length, 0)
  copyStatus.value = { text: `Copying ${bases.toLocaleString()} bp…`, failed: false, pending: true }

  // Rejecting a superseded copy keeps it from overwriting the newer one
  const text = fetchSpanSequence(props.source, ranges, { maxLength: props.maxCopyLength }).then(sequence => {
    if (copyId !== latestCopy) throw new Error('Replaced by a newer copy')
    return convert(sequence)
  })
  try {
    await copyPending(text, payload)
    if (copyId === latestCopy) copyStatus.value = { text: `Copied ${describeCopy(await text)}`, failed: false }
  } catch (e) {
    if (copyId === latestCopy) copyStatus.value = { text: `Couldn't copy: ${e.message}`, failed: true }
  }
}

async function copySelection() {
  if (!canCopy.value || selectedRanges.value.length === 0) return
  const ranges = selectedRanges.value.map(r => new Range(r.start, r.end, r.orientation))
  await copyRanges(ranges, {
    describeCopy: sequence => `${sequence.length.toLocaleString()} bp`,
    payload: { selection: { ranges } }
  })
}

// Mixed-strand (trans-spliced) features are left out: their ranges' coding order is ambiguous
function canTranslate({ type, span: { ranges } }) {
  return canCopy.value && type.toUpperCase() === 'CDS' && ranges.length > 0 &&
    ranges.every(r => r.orientation === ranges[0].orientation)
}

async function copyTranslation({ caption, attributes, span: { ranges } }) {
  const startIndefinite = ranges[0].orientation === Orientation.MINUS
    ? ranges.at(-1).endIndefinite
    : ranges[0].startIndefinite
  await copyRanges(ranges, {
    convert: sequence => translateCodingRegion(sequence, attributes, { startIndefinite }),
    describeCopy(protein) {
      const residues = protein.replace(/\*$/, '').length.toLocaleString()
      return `translation${caption ? ` of ${caption}` : ''} (${residues} aa)`
    }
  })
}

// --- Loading ---

const loader = shallowRef(null)
let loaderScope = null

watch(() => props.source, source => {
  loaderScope?.stop()
  loaderScope = effectScope(true)
  loader.value = loaderScope.run(() => useGenomeLoader(source))

  const distance = zoom => Math.abs(Math.log(zoom.value / props.initialZoom))
  basesPerLine.value = zooms.value.reduce((best, zoom) => distance(zoom) < distance(best) ? zoom : best).value
  markedPosition.value = null
  gotoText.value = ''
  gotoInvalid.value = false
  selection.unselect()
  copyStatus.value = null
  latestCopy++
  setScroll(0)
}, { immediate: true })

watch([loader, firstLine, lastLine, basesPerLine], () => {
  loader.value.setWindow(firstLine.value * basesPerLine.value, (lastLine.value + 1) * basesPerLine.value, basesPerLine.value)
}, { immediate: true })

const loading = computed(() => loader.value.loading.value)
const error = computed(() => loader.value.error.value)

// --- Drawing ---

const typeSource = Symbol('genome-viewer-types')
watch(() => loader.value.annotations.value, annotations => {
  setAnnotationTypesForSource(typeSource, annotations.map(a => a.type))
}, { immediate: true })

const visibleAnnotations = computed(() => {
  if (!showAnnotations.value) return []
  const visible = loader.value.annotations.value.filter(a =>
    !hiddenTypes.value.has(a.type) && (showHiddenAnnotations.value || !isAnnotationHidden(a)))
  return basesPerLine.value >= COLLAPSE_GENES_FROM
    ? collapseGeneParts(visible, { length: length.value, circular: circular.value })
    : visible
})

const lines = computed(() => layoutGenomeLines({
  annotations: visibleAnnotations.value,
  bins: showAnnotations.value ? loader.value.bins.value : [],
  firstLine: firstLine.value,
  lastLine: lastLine.value,
  basesPerLine: basesPerLine.value,
  pixelsPerBase: pixelsPerBase.value,
  length: length.value,
  circular: circular.value,
  maxRows: MAX_ROWS
}))

// Rows stack upward from the bar
function rowY(row) {
  return BAR_Y - (row + 1) * ROW_HEIGHT
}

// Outline of one segment, pointed if it carries the feature's 3' end
function segmentPath(item, index) {
  const { x, width } = item.segments[index]
  return generateArrowPath({
    left: x,
    right: x + width,
    height: FEATURE_HEIGHT,
    blockWidth: ARROW_WIDTH,
    arrowEdge: ARROW_EDGE,
    orientation: index === pointedSegment(item) ? item.annotation.orientation : Orientation.NONE,
    stackDirection: 'down'
  })
}

function pointedSegment(item) {
  const { orientation } = item.annotation
  if (orientation === Orientation.PLUS && item.isEnd) return lastSegment(item)
  if (orientation === Orientation.MINUS && item.isStart) return firstSegment(item)
  return -1
}

// Minus-strand spans may list their ranges in either order, so go by position
function firstSegment({ segments }) {
  return segments.reduce((best, s, i) => s.x < segments[best].x ? i : best, 0)
}

function lastSegment({ segments }) {
  return segments.reduce((best, s, i) => s.x + s.width > segments[best].x + segments[best].width ? i : best, 0)
}

// Captions go in the widest segment, where they won't cross an intron
function captionX(item) {
  if (item.segments.length === 0) return null
  const widest = item.segments.reduce((best, s) => s.width > best.width ? s : best)
  const fits = captionFits(item.annotation.caption, widest.width, { arrowWidth: ARROW_WIDTH, charWidth: CAPTION_CHAR_WIDTH })
  return fits ? widest.x + widest.width / 2 : null
}

const colors = loadAnnotationColors()

function typeColor(type) {
  return colors[type] || colors._default
}

// Gradients scale to the shape they fill, so one per color and pair of ends is enough
function fadeId(type, { fadeStart, fadeEnd }) {
  const ends = `${fadeStart ? 'start' : ''}${fadeEnd ? 'end' : ''}`
  return `genome-fade-${ends}-${typeColor(type).replace(/\W/g, '')}`
}

function isFaded(segment) {
  return (segment.fadeStart || segment.fadeEnd) && segment.width >= MIN_FADE_WIDTH
}

const gradients = computed(() => {
  const byId = new Map()
  for (const line of lines.value) {
    for (const { annotation: { type }, segments } of line.items) {
      for (const segment of segments.filter(isFaded)) {
        const id = fadeId(type, segment)
        if (!byId.has(id)) byId.set(id, fadeStops(typeColor(type), segment.fadeStart, segment.fadeEnd))
      }
    }
  }
  return byId
})

function segmentFill(type, segment) {
  return isFaded(segment) ? `url(#${fadeId(type, segment)})` : typeColor(type)
}

function describe({ caption, type, span }) {
  return `${caption ? `${caption} (${type})` : type}\n${span.toGenBank()}`
}

function densityOpacity(count) {
  return 0.15 + 0.75 * count / (count + 5)
}

const marker = computed(() => {
  if (markedPosition.value === null) return null
  const index = Math.floor(markedPosition.value / basesPerLine.value)
  return { index, x: (markedPosition.value % basesPerLine.value + 0.5) * pixelsPerBase.value }
})

// --- Navigation ---

function handleScroll() {
  scrollTop.value = container.value.scrollTop
}

function setScroll(top) {
  scrollTop.value = Math.max(0, Math.min(top, totalHeight.value - viewportHeight.value))
  // The page must reach its new height before the browser will accept the offset
  nextTick(() => {
    if (container.value) container.value.scrollTop = scrollTop.value
  })
}

/** Scroll a 0-based position to the middle of the view. */
function scrollToPosition(position) {
  const line = Math.floor(position / basesPerLine.value)
  setScroll(TOP_MARGIN + (line + 0.5) * LINE_HEIGHT - viewportHeight.value / 2)
}

/** Change the zoom, keeping the same place in view. Ignores levels not on offer. */
function setZoom(value) {
  if (!zooms.value.some(zoom => zoom.value === value)) return

  // Hold on to the marked position if it's in view, or else the middle line
  const markedLine = marker.value?.index
  const markerVisible = markedLine >= firstLine.value && markedLine <= lastLine.value
  const middle = Math.floor((scrollTop.value + viewportHeight.value / 2 - TOP_MARGIN) / LINE_HEIGHT)
  const atTop = scrollTop.value === 0
  const position = markerVisible
    ? markedPosition.value
    : Math.min((middle + 0.5) * basesPerLine.value, length.value - 1)

  basesPerLine.value = value
  if (atTop && !markerVisible) setScroll(0)
  else scrollToPosition(position)
}

// Accepts a 1-based position, or a range such as 1,000..2,000 to select
function handleGoto() {
  const match = gotoText.value.replace(/[,\s]/g, '').match(/^(\d+)(?:(?:\.\.|-)(\d+))?$/)
  const start = Number(match?.[1])
  const end = match?.[2] === undefined ? start : Number(match[2])
  gotoInvalid.value = !match || start < 1 || end < start || end > length.value
  if (gotoInvalid.value) return

  if (match[2] === undefined) {
    markedPosition.value = start - 1
  } else {
    markedPosition.value = null
    selection.select([new Range(start - 1, end, Orientation.PLUS)])
    emitSelect()
  }
  scrollToPosition(start - 1)
}

// --- Sizing ---

let resizeObserver = null

function measure() {
  if (!container.value) return
  viewportWidth.value = container.value.clientWidth || viewportWidth.value
  viewportHeight.value = container.value.clientHeight || viewportHeight.value
}

function closeConfigPanel() {
  configPanelOpen.value = false
}

onMounted(() => {
  measure()
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(container.value)
  }
  document.addEventListener('click', closeConfigPanel)
})

onUnmounted(() => {
  resizeObserver?.disconnect()
  stopPress()
  document.removeEventListener('click', closeConfigPanel)
  loaderScope?.stop()
  removeAnnotationTypeSource(typeSource)
})

defineExpose({ basesPerLine, selection, scrollToPosition, setZoom, copySelection })
</script>

<template>
  <div class="genome-viewer">
    <Toolbar
      :zoom-level="basesPerLine"
      :available-zooms="zooms"
      :help-text="HELP_TEXT"
      :config-panel-open="configPanelOpen"
      :config-items="moduleConfigItems"
      @zoom-change="setZoom"
      @toggle-config="configPanelOpen = !configPanelOpen"
    >
      <template #title>
        <slot name="title">{{ length.toLocaleString() }} bp</slot>
      </template>
      <template v-if="$slots.info" #info>
        <slot name="info" />
      </template>
      <template #toolbar>
        <form class="goto-form" @submit.prevent="handleGoto">
          <input
            v-model="gotoText"
            class="goto-input"
            :class="{ invalid: gotoInvalid }"
            type="text"
            placeholder="Position or range"
            aria-label="Go to position or range"
            :aria-invalid="gotoInvalid"
            :title="gotoInvalid ? `Enter a position from 1 to ${length.toLocaleString()}, or a range such as 100..200` : null"
            @input="gotoInvalid = false"
          >
        </form>
        <slot name="toolbar" />
      </template>
      <template #config>
        <slot name="config" />
      </template>
    </Toolbar>

    <div class="genome-body">
      <div ref="container" class="genome-container" tabindex="0" @scroll="handleScroll" @keydown="handleKeyDown">
        <div class="genome-spacer" :style="{ height: `${totalHeight}px` }">
          <!-- SelectionLayer finds its svg by the editor-svg class -->
          <svg
            ref="svg"
            class="genome-svg editor-svg"
            :width="LEFT_MARGIN + lineWidth + RIGHT_MARGIN"
            :height="lines.length * LINE_HEIGHT"
            :style="{ top: `${TOP_MARGIN + firstLine * LINE_HEIGHT}px` }"
            @mousedown="handleMouseDown"
            @contextmenu.prevent="handleContextMenu($event)"
          >
            <defs>
              <linearGradient v-for="[id, stops] in gradients" :id="id" :key="id">
                <stop
                  v-for="stop in stops" :key="stop.offset"
                  :offset="stop.offset" :stop-color="stop.color" :stop-opacity="stop.opacity"
                />
              </linearGradient>
            </defs>
            <g
              v-for="line in lines"
              :key="line.index"
              class="genome-line"
              :data-line="line.index"
              :transform="`translate(${LEFT_MARGIN}, ${(line.index - firstLine) * LINE_HEIGHT})`"
            >
              <text class="position-label" x="-10" :y="BAR_Y + BAR_HEIGHT - 1" text-anchor="end">
                {{ (line.start + 1).toLocaleString() }}
              </text>
              <rect
                class="genome-bar" x="0" :y="BAR_Y"
                :width="(line.end - line.start) * pixelsPerBase" :height="BAR_HEIGHT"
              />
              <rect
                v-for="bin in line.bins"
                :key="bin.x"
                class="density-bin"
                :x="bin.x" :y="BAR_Y" :width="bin.width" :height="BAR_HEIGHT"
                :opacity="densityOpacity(bin.count)"
              >
                <title>{{ bin.count }} small {{ bin.count === 1 ? 'feature' : 'features' }}: zoom in to see</title>
              </rect>

              <g
                v-for="item in line.items"
                :key="item.key"
                class="genome-feature"
                :data-annotation-id="item.id"
                :transform="`translate(0, ${rowY(item.row)})`"
                @click="handleFeatureClick($event, item.annotation)"
                @contextmenu.prevent.stop="handleContextMenu($event, { annotation: item.annotation })"
              >
                <title>{{ describe(item.annotation) }}</title>
                <line
                  v-if="item.hasIntrons"
                  class="intron"
                  :x1="item.x" :x2="item.x + item.width" :y1="FEATURE_HEIGHT / 2" :y2="FEATURE_HEIGHT / 2"
                  :stroke="typeColor(item.annotation.type)"
                />
                <path
                  v-for="(segment, i) in item.segments"
                  :key="i"
                  :d="segmentPath(item, i)"
                  :fill="segmentFill(item.annotation.type, segment)"
                  :opacity="isFaded(segment) ? 1 : 0.7"
                />
                <text
                  v-if="captionX(item) !== null"
                  class="feature-caption" :x="captionX(item)" :y="FEATURE_HEIGHT - 3" text-anchor="middle"
                >{{ item.annotation.caption }}</text>
              </g>

              <text v-if="line.hiddenCount" class="more-features" :x="lineWidth + 6" :y="BAR_Y - 4">
                +{{ line.hiddenCount }}
                <title>{{ line.hiddenCount }} more here: zoom in to see</title>
              </text>
              <line
                v-if="marker?.index === line.index"
                class="position-marker"
                :x1="marker.x" :x2="marker.x" y1="0" :y2="BAR_Y + BAR_HEIGHT + 4"
              />
            </g>
            <SelectionLayer
              @select="emitSelect"
              @merge="emitSelect"
              @handle-contextmenu="handleContextMenu($event.event, { layerTarget: { layer: 'selection', rangeIndex: $event.rangeIndex, handleType: $event.handleType } })"
            />
          </svg>
        </div>
      </div>

      <div v-if="selectionSummary || copyStatus" class="selection-summary" role="status">
        {{ selectionSummary }}
        <span v-if="copyStatus" :class="{ failed: copyStatus.failed }">{{ copyStatus.text }}</span>
      </div>
      <div v-if="error" class="genome-status error" role="alert">
        Couldn't load some features: {{ error.message }}
        <button class="retry-button" @click="loader.retry()">Retry</button>
      </div>
      <div v-else-if="loading" class="genome-status" role="status">Loading…</div>
    </div>

    <ContextMenu
      :visible="menu.visible" :x="menu.x" :y="menu.y" :items="menu.items"
      @close="menu.visible = false"
    />
  </div>
</template>

<style scoped>
.genome-viewer {
  display: flex;
  flex-direction: column;
  height: 100%;
  font-family: system-ui, -apple-system, sans-serif;
}

.genome-body {
  position: relative;
  flex: 1;
  min-height: 0;
}

.genome-container {
  height: 100%;
  overflow: auto;
  background: white;
}

.genome-spacer {
  position: relative;
}

.genome-svg {
  position: absolute;
  left: 0;
  display: block;
  overflow: visible;
  user-select: none;
}

/* Let clicks reach the features underneath; the handles still take the mouse */
.genome-viewer :deep(.selection) {
  pointer-events: none;
}

.position-label,
.more-features {
  font-size: 11px;
  fill: #666;
}

.genome-bar {
  fill: #e0e0e0;
}

.density-bin {
  fill: #455a64;
}

.genome-feature {
  cursor: pointer;
}

.genome-feature path {
  stroke: black;
  stroke-width: 0.5;
}

.genome-feature:hover path {
  opacity: 1;
}

.intron {
  stroke-width: 1.5;
}

.feature-caption {
  font-size: 10px;
  fill: black;
  pointer-events: none;
}

.position-marker {
  stroke: #d32f2f;
  stroke-width: 1.5;
  pointer-events: none;
}

.goto-form {
  display: inline-flex;
}

.goto-input {
  width: 11rem;
  padding: 0.25rem 0.5rem;
  font-size: 14px;
  border: 1px solid #ccc;
  border-radius: 4px;
}

.goto-input.invalid {
  border-color: #d32f2f;
}

.selection-summary {
  left: 12px;
}

.selection-summary .failed {
  color: #b71c1c;
}

.genome-status {
  right: 24px;
}

.selection-summary,
.genome-status {
  position: absolute;
  bottom: 12px;
  padding: 0.4rem 0.75rem;
  font-size: 13px;
  color: #555;
  background: white;
  border: 1px solid #ccc;
  border-radius: 4px;
}

.genome-status.error {
  color: #b71c1c;
  border-color: #e57373;
}

.retry-button {
  margin-left: 0.5rem;
}
</style>
