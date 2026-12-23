import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { parseGenBank } from './genbank-parser.js'
import { createInMemoryGenomeSource } from '../src/utils/genomeSource.js'

// Komagataella phaffii (Pichia pastoris) GS115 chromosome 1, NCBI NC_012963.1
const CHROMOSOME = join(process.cwd(), 'testfile/pichia_chr1.gb.gz')

describe('a real chromosome', () => {
  let parsed
  let source

  beforeAll(() => {
    parsed = parseGenBank(gunzipSync(readFileSync(CHROMOSOME)).toString('utf8'))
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

  it('serves sequence by range', async () => {
    expect(await source.fetchSequence(1000000, 1000060)).toBe(parsed.sequence.slice(1000000, 1000060))
  })
})
