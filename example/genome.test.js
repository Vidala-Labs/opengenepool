import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { parseGenBank } from './genbank-parser.js'
import { createInMemoryGenomeSource } from '../src/utils/genomeSource.js'
import { fetchSpanSequence } from '../src/utils/spanSequence.js'
import { translateCodingRegion } from '../src/utils/translation.js'

// Komagataella phaffii (Pichia pastoris) GS115 chromosome 1, NCBI NC_012963.1
const CHROMOSOME = join(process.cwd(), 'testfile/pichia_chr1.gb.gz')

describe('a real chromosome', () => {
  let text
  let parsed
  let source

  beforeAll(() => {
    text = gunzipSync(readFileSync(CHROMOSOME)).toString('utf8')
    parsed = parseGenBank(text)
    source = createInMemoryGenomeSource(parsed)
  })

  it('parses completely', () => {
    expect(parsed.sequence).toHaveLength(2798491)
    const count = type => parsed.annotations.filter(a => a.type === type).length
    expect([count('gene'), count('mRNA'), count('CDS')]).toEqual([1538, 1538, 1538])
    expect(parsed.annotations.every(a => a.span.bounds.end <= parsed.sequence.length)).toBe(true)
  })

  it('finds the same features as a full scan', async () => {
    for (const start of [0, 700000, 1399000, 2790000]) {
      const end = Math.min(start + 20000, source.length)
      const expected = parsed.annotations
        .filter(({ span }) => span.bounds.start < end && span.bounds.end > start)
        .map(a => a.id).sort()
      const { annotations } = await source.fetchAnnotations(start, end)
      expect(expected.length).toBeGreaterThan(0)
      expect(annotations.map(a => a.id).sort()).toEqual(expected)
    }
  })

  it('accounts for every feature once at any zoom', async () => {
    for (const basesPerLine of [1000, 100000, 1000000, source.length]) {
      const { annotations, bins } = await source.fetchAnnotations(0, source.length, { basesPerLine })
      const summarized = bins.reduce((sum, bin) => sum + bin.count, 0)
      expect(annotations.length + summarized).toBe(parsed.annotations.length)
    }
  })

  it('translates every coding region to the protein NCBI lists for it', async () => {
    // The parser keeps only the first line of long qualifiers, so read these directly
    const proteins = [...text.matchAll(/\/translation="([^"]+)"/g)].map(m => m[1].replace(/\s/g, ''))
    const regions = parsed.annotations.filter(a => a.type === 'CDS')
    expect(proteins).toHaveLength(regions.length)

    const mismatches = []
    for (const [i, { span, attributes }] of regions.entries()) {
      const protein = translateCodingRegion(await fetchSpanSequence(source, span.ranges), attributes)
      if (protein.replace(/\*$/, '') !== proteins[i]) mismatches.push(attributes.locus_tag)
    }
    expect(mismatches).toEqual([])
  })

  it('serves sequence by range', async () => {
    expect(await source.fetchSequence(1000000, 1000060)).toBe(parsed.sequence.slice(1000000, 1000060))
  })
})
