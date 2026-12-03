import { describe, expect, it } from 'vitest'
import type { BlockSample, CalRow } from '../../src/calibration/types'
import type { Vec3 } from '../../src/color/spaces'
import { MATCH_LIMITS, formatReading, matchPad, matchRow, outsideKit } from '../../src/match/match'
import type { PadReading } from '../../src/strips/pads'
import { fakeSample } from '../helpers'

function row(values: number[], labs: (Vec3 | null)[], kitRange: CalRow['kitRange'] = null, warn: number[] = []): CalRow {
  return {
    key: 'test',
    name: 'Test',
    unit: 'ppm',
    values,
    kitRange,
    blocks: labs.map((lab, i): BlockSample | null => (lab ? { ...fakeSample(values[i], lab), warnings: warn.includes(i) ? ['edge'] : [] } : null)),
  }
}
const def = (values: number[], extra: { decimals?: number; openTop?: boolean } = {}) => ({ values, ...extra })

// A row whose colors run along a straight line in Lab, so interpolation is exact.
const V = [0, 10, 25, 50]
const LINE: Vec3[] = [
  [90, 0, 10],
  [80, 10, 30],
  [70, 20, 50],
  [60, 30, 70],
]

describe('matchRow', () => {
  it('reads a block exactly at that block', () => {
    const m = matchRow([70, 20, 50], row(V, LINE), def(V))!
    expect(m.value).toBe(25)
    expect(m.text).toBe('25')
    expect(m.nearest).toBe(2)
    expect(m.deltaE).toBeLessThan(1e-6)
    expect(m.flags).toEqual([])
  })

  it('interpolates linearly between the two blocks the pad falls between', () => {
    const m = matchRow([75, 15, 40], row(V, LINE), def(V))!
    expect(m.value).toBeCloseTo(17.5, 6)
    expect([m.nearest, m.toward].sort()).toEqual([1, 2])
    expect(m.deltaE).toBeLessThan(1e-6)
  })

  it('only interpolates between neighbours, never across a block', () => {
    // 10 looks unlike both 0 and 25; a pad halfway between the 0 and 25 colors must not read 12.5.
    const labs: Vec3[] = [
      [90, 0, 10],
      [80, 40, 30],
      [70, 0, 50],
      [60, 0, 70],
    ]
    const m = matchRow([80, 0, 30], row(V, labs), def(V))!
    expect(Math.abs((m.toward ?? m.nearest) - m.nearest)).toBeLessThanOrEqual(1)
    expect(m.flags).toContain('uncertain')
  })

  it('holds at the first and last block beyond the chart', () => {
    expect(matchRow([95, -5, 0], row(V, LINE), def(V))!.value).toBe(0)
    expect(matchRow([55, 35, 80], row(V, LINE), def(V))!.value).toBe(50)
  })

  it('flags a pad that matches badly, or not at all', () => {
    const near = matchRow([70, 40, 50], row(V, LINE), def(V))!
    expect(near.deltaE).toBeGreaterThan(MATCH_LIMITS.uncertain)
    expect(near.deltaE).toBeLessThanOrEqual(MATCH_LIMITS.offChart)
    expect(near.flags).toContain('uncertain')
    const far = matchRow([40, -40, -40], row(V, LINE), def(V))!
    expect(far.flags).toContain('off-chart')
    expect(far.flags).not.toContain('uncertain')
  })

  it('flags steps the chart can hardly tell apart', () => {
    // Like Fluoride 0, 10 and 25: nearly the same crimson.
    const labs: Vec3[] = [
      [32, 49, 22],
      [32.5, 49, 22.5],
      [33, 48, 26],
      [37, 41, 29],
    ]
    expect(matchRow([32.3, 49, 22.3], row(V, labs), def(V))!.flags).toContain('unresolved')
    // Right on a block whose neighbour looks the same: it could be either.
    expect(matchRow([32, 49, 22], row(V, labs), def(V))!.flags).toContain('unresolved')
    // Right on a block whose neighbours are distinct: no doubt.
    expect(matchRow([37, 41, 29], row(V, labs), def(V))!.flags).not.toContain('unresolved')
  })

  it('flags readings outside the kit range, gaps in the calibration and warned blocks', () => {
    expect(matchRow([70, 20, 50], row(V, LINE, { min: 0, max: 10 }), def(V))!.flags).toContain('outside-kit')
    expect(matchRow([80, 10, 30], row(V, LINE, { min: 0, max: 10 }), def(V))!.flags).not.toContain('outside-kit')
    const gappy = row(V, [LINE[0], null, LINE[2], LINE[3]])
    const m = matchRow([75, 15, 40], gappy, def(V))!
    expect(m.flags).toContain('chart-gap')
    expect(matchRow([70, 20, 50], row(V, LINE, null, [2]), def(V))!.flags).toContain('chart-warning')
  })

  it('returns null for a row with no sampled blocks', () => {
    expect(matchRow([70, 20, 50], row(V, [null, null, null, null]), def(V))).toBeNull()
  })
})

describe('formatReading', () => {
  it('uses the row decimals, open tops and size-appropriate decimals', () => {
    expect(formatReading(def([6, 6.4, 6.8, 7.2], { decimals: 1 }), 7.23)).toBe('7.2')
    expect(formatReading(def([0, 0.5, 1, 3, 10], { openTop: true }), 10)).toBe('10+')
    expect(formatReading(def([0, 0.002, 0.005, 0.01, 0.02]), 0.0031)).toBe('0.003')
    expect(formatReading(def([0, 0.5, 1]), 0.75)).toBe('0.75')
    expect(formatReading(def([0, 5, 10]), 7.25)).toBe('7.3')
    expect(formatReading(def([0, 50, 75]), 62.4)).toBe('62')
    expect(formatReading(def([0, 5]), 0)).toBe('0')
  })

  it("rounds to about a tenth of the chart's step where the pad was read", () => {
    expect(formatReading(def([0, 40, 80]), 0.041, 40)).toBe('0')
    expect(formatReading(def([0, 40, 80]), 12.4, 40)).toBe('12')
    expect(formatReading(def([0, 0.002, 0.005]), 0.00312, 0.003)).toBe('0.0031')
    expect(formatReading(def([0, 0.1, 0.5]), 0.008, 0.1)).toBe('0.01')
    expect(formatReading(def([0, 5, 10]), 2.53, 5)).toBe('2.5')
  })
})

describe('outsideKit', () => {
  const values = [0, 10, 25, 50]
  it("calls a reading outside once it's nearer a block outside the box", () => {
    expect(outsideKit(values, { min: 0, max: 10 }, 15)).toBe(false)
    expect(outsideKit(values, { min: 0, max: 10 }, 18)).toBe(true)
    expect(outsideKit(values, { min: 0, max: 0 }, 4)).toBe(false)
    expect(outsideKit(values, { min: 0, max: 0 }, 6)).toBe(true)
    expect(outsideKit(values, { min: 10, max: 25 }, 6)).toBe(false)
    expect(outsideKit(values, { min: 10, max: 25 }, 4)).toBe(true)
    expect(outsideKit(values, { min: 25, max: 50 }, 50)).toBe(false)
  })
})

describe('matchPad', () => {
  it("carries over the pad's measurement caveats", () => {
    const pad = { lab: [70, 20, 50], warnings: ['clipped', 'white-plastic'] } as unknown as PadReading
    const m = matchPad(pad, row(V, LINE), def(V))!
    expect(m.flags).toEqual(expect.arrayContaining(['clipped', 'white-plastic']))
  })
})
