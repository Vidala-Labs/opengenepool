/**
 * OpenGenePool - DNA Sequence Editor
 * A Vue.js component library for viewing and editing DNA sequences.
 */

// Components
export { default as SequenceEditor } from './components/SequenceEditor.vue'
export { default as AlignmentEditor } from './components/AlignmentEditor.vue'
export { default as GenomeViewer } from './components/GenomeViewer.vue'
export { default as AnnotationLayer } from './components/AnnotationLayer.vue'

// Composables
export { useEditorState } from './composables/useEditorState.js'
export { useGraphics } from './composables/useGraphics.js'
export { SequenceDocument } from './composables/SequenceDocument.js'

// Pluggable id generation — install a host generator (e.g. server-synchronized
// UUIDv7) for new annotation ids; defaults to guarded crypto.randomUUID().
export { setUuidGenerator } from './utils/uuid.js'

// Utilities
export {
  reverseComplement,
  Range,
  Span,
  Orientation
} from './utils/dna.js'

export {
  Annotation,
  AnnotationFragment,
  ANNOTATION_COLORS,
  getAnnotationColor
} from './utils/annotation.js'

export { createInMemoryGenomeSource } from './utils/genomeSource.js'

export {
  align,
  loadWasm as preloadAlignmentWasm,
  scoreMatch,
  buildCoordinateMap,
  mapCoordinate,
  buildReverseCoordinateMap,
  mapAnnotationThroughAlignment
} from './utils/alignment.js'

// Extensions
export { SearchExtension } from './extensions/SearchExtension/index.js'
export { ORFFinderExtension } from './extensions/ORFFinderExtension/index.js'
export { BlastExtension } from './extensions/BlastExtension/index.js'
export { RestrictionExtension } from './extensions/RestrictionExtension/index.js'
export { PrimerBindExtension } from './extensions/PrimerBindExtension/index.js'
