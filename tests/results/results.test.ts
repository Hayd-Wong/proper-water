import { describe, expect, it } from 'vitest'
import { CHART } from '../../src/chart/definition'
import { emptyCalibration, withBlock, withKitRange } from '../../src/calibration/calibration'
import type { Calibration } from '../../src/calibration/types'
import type { Vec3 } from '../../src/color/spaces'
import { csvCell, stripsCsv, summaryCsv } from '../../src/results/csv'
import { MAX_SHOT_SPREAD, buildStrips, groupResults, meanAndSd } from '../../src/results/results'
import type { StripItem, StripLabels } from '../../src/strips/labels'
import type { PadReading } from '../../src/strips/pads'
import { fakeSample } from '../helpers'

const HARD = CHART.findIndex((r) => r.key === 'hardness') // 0, 25, 50, 120, 250, 425
const CU = CHART.findIndex((r) => r.key === 'copper') // 0, 0.5, 1, 3, 10+
// Rows whose block colors run along straight lines in Lab, so readings are exact.
const HARD_LABS: Vec3[] = [
  [90, 0, 10],
  [80, 10, 30],
  [70, 20, 50],
  [60, 30, 70],
  [50, 40, 90],
  [40, 50, 110],
]
const CU_LABS: Vec3[] = [
  [85, 20, 40],
  [80, 25, 40],
  [75, 30, 40],
  [70, 35, 40],
  [65, 40, 40],
]

function calibration(): Calibration {
  let cal = emptyCalibration()
  HARD_LABS.forEach((lab, i) => (cal = withBlock(cal, { row: HARD, index: i }, fakeSample(CHART[HARD].values[i], lab))))
  CU_LABS.forEach((lab, i) => (cal = withBlock(cal, { row: CU, index: i }, fakeSample(CHART[CU].values[i], lab))))
  return withKitRange(cal, CU, { min: 0, max: 1 })
}
const CAL = calibration()

/** Pad readings for one photo: Hardness and Copper colors given, the rest an arbitrary white. */
function pads(hard: Vec3, cu: Vec3 = CU_LABS[0], warnings: string[] = []): PadReading[] {
  return Array.from({ length: 16 }, (_, k) => ({ lab: k === HARD ? hard : k === CU ? cu : [95, 0, 2], warnings }) as unknown as PadReading)
}

let n = 0
function item(labels: Partial<StripLabels>, taken: string): StripItem {
  const id = `p${++n}`
  return { id, name: `IMG_${n}.HEIC`, taken, labels: { id, fountain: 'F1', sampleType: 'first-draw', testDay: '2026-11-23', strip: 1, ...labels } }
}

describe('buildStrips', () => {
  it("averages a strip's repeat shots before reading the chart", () => {
    const a = item({}, '2026-11-23T13:32:10')
    const b = item({}, '2026-11-23T13:32:11')
    const { strips } = buildStrips([a, b], new Map([[a.id, pads([74, 16, 42])], [b.id, pads([76, 14, 38])]]), CAL)
    expect(strips).toHaveLength(1)
    const r = strips[0].readings[HARD]!
    expect(r.match.value).toBeCloseTo(37.5, 6) // the mean color, halfway from 25 to 50
    expect(r.shots).toBe(2)
    expect(r.spread).toBeLessThan(MAX_SHOT_SPREAD)
    expect(r.flags).not.toContain('shots-differ')
    expect(strips[0].shots.map((s) => s.name)).toEqual([a.name, b.name])
    // A row that isn't calibrated has no reading.
    expect(strips[0].readings[1]).toBeNull()
  })

  it('flags repeat shots that disagree, and carries over pad caveats', () => {
    const a = item({}, '2026-11-23T13:32:10')
    const b = item({}, '2026-11-23T13:32:11')
    const { strips } = buildStrips([a, b], new Map([[a.id, pads(HARD_LABS[1], CU_LABS[0], ['clipped'])], [b.id, pads(HARD_LABS[2])]]), CAL)
    const r = strips[0].readings[HARD]!
    expect(r.spread).toBeGreaterThan(MAX_SHOT_SPREAD)
    expect(r.flags).toEqual(expect.arrayContaining(['shots-differ', 'clipped']))
  })

  it("leaves out photos that can't be placed in a strip yet, saying why", () => {
    const unlabeled = item({ fountain: null }, '2026-11-23T13:30:00')
    const unnumbered = item({ strip: null }, '2026-11-23T13:31:00')
    // Both labeled strip 2, but taken ten minutes apart: a labeling slip.
    const slipA = item({ strip: 2 }, '2026-11-23T13:40:00')
    const slipB = item({ strip: 2 }, '2026-11-23T13:50:00')
    const noPads = item({ strip: 3 }, '2026-11-23T14:00:00')
    const ok = item({ strip: 4 }, '2026-11-23T14:10:00')
    const all = [unlabeled, unnumbered, slipA, slipB, noPads, ok]
    const { strips, skipped } = buildStrips(all, new Map(all.filter((i) => i !== noPads).map((i) => [i.id, pads(HARD_LABS[0])])), CAL)
    expect(strips.map((s) => s.strip)).toEqual([4])
    expect(skipped).toEqual({ needsLabels: [unlabeled.id], noNumber: [unnumbered.id], conflicts: [slipA.id, slipB.id], noPads: [noPads.id] })
  })
})

describe('groupResults', () => {
  const s1 = item({ strip: 1 }, '2026-11-23T13:00:00')
  const s2 = item({ strip: 2 }, '2026-11-23T13:05:00')
  const s3 = item({ strip: 3 }, '2026-11-23T13:10:00')
  const s4 = item({ strip: 1, testDay: '2026-11-30' }, '2026-11-30T13:00:00')
  const flush = item({ strip: 1, sampleType: 'flush' }, '2026-11-23T13:20:00')
  const other = item({ strip: 1, fountain: 'F2' }, '2026-11-23T13:30:00')
  const padMap = new Map<string, PadReading[]>([
    [s1.id, pads(HARD_LABS[1], CU_LABS[4])], // 25, and Copper at the open top (10+)
    [s2.id, pads(HARD_LABS[2], CU_LABS[3])], // 50, Copper 3
    [s3.id, pads([40, -40, -40], CU_LABS[0])], // matches no Hardness block
    [s4.id, pads(HARD_LABS[3])], // 120
    [flush.id, pads(HARD_LABS[0])],
    [other.id, pads(HARD_LABS[0])],
  ])
  const { strips } = buildStrips([other, flush, s4, s3, s2, s1], padMap, CAL)
  const fountains = [
    { code: 'F2', building: 'Snell', note: '' },
    { code: 'F1', building: 'Curry', note: '' },
  ]

  it('groups by fountain (list order) and sample type, n = strips, leaving no-match readings out', () => {
    const groups = groupResults(strips, fountains, CAL, { byDay: false })
    expect(groups.map((g) => `${g.fountain} ${g.sampleType}`)).toEqual(['F2 first-draw', 'F1 first-draw', 'F1 flush'])
    const g = groups[1]
    expect(g.strips.map((s) => s.strip)).toEqual([1, 2, 3, 1])
    expect(g.days).toEqual(['2026-11-23', '2026-11-30'])
    const p = g.params[HARD]
    expect(p.strips).toBe(4)
    expect(p.leftOut).toBe(1)
    expect(p.n).toBe(3)
    expect(p.mean).toBeCloseTo((25 + 50 + 120) / 3, 6)
    expect(p.sd).toBeCloseTo(Math.sqrt(((25 - 65) ** 2 + (50 - 65) ** 2 + (120 - 65) ** 2) / 2), 6)
    expect(p.text).toBe('65')
    expect(p.min).toBe(25)
    expect(p.max).toBe(120)
  })

  it('splits by day when asked', () => {
    const groups = groupResults(strips, fountains, CAL, { byDay: true })
    const f1 = groups.filter((g) => g.fountain === 'F1' && g.sampleType === 'first-draw')
    expect(f1.map((g) => [g.testDay, g.params[HARD].n])).toEqual([
      ['2026-11-23', 2],
      ['2026-11-30', 1],
    ])
    expect(f1[1].params[HARD].sd).toBeNull()
  })

  it('marks a mean that includes open-top readings as a lower bound, and checks the kit range', () => {
    const g = groupResults(strips, fountains, CAL, { byDay: true }).find((x) => x.fountain === 'F1' && x.testDay === '2026-11-23' && x.sampleType === 'first-draw')!
    const cu = g.params[CU]
    expect(cu.atLeast).toBe(true)
    expect(cu.text).toBe('≥ 4.3') // (10 + 3 + 0) / 3, with 10 meaning 10 or more
    expect(cu.outside).toBe(true)
    expect(cu.outsideCount).toBe(2)
  })

  it('writes CSV files a spreadsheet opens cleanly', () => {
    const groups = groupResults(strips, fountains, CAL, { byDay: false })
    const csv = stripsCsv(strips, fountains)
    expect(csv.startsWith('﻿Fountain,Building,Sample,Test day,Strip,Shots,Photos,Total Hardness (ppm),Total Hardness ΔE00,Total Hardness flags')).toBe(true)
    const lines = csv.trim().split('\r\n')
    expect(lines).toHaveLength(1 + strips.length)
    const s1Line = lines.find((l) => l.includes(s1.name))!.split(',')
    expect(s1Line.slice(0, 7)).toEqual(['F1', 'Curry', 'First-draw', '2026-11-23', '1', '1', s1.name])
    expect(s1Line[7]).toBe('25')
    // Copper 10+ is written as 10, and said to be at the top.
    const cuCol = 7 + CU * 3
    expect(s1Line[cuCol]).toBe('10')
    expect(s1Line[cuCol + 2]).toContain('at or above the top block')

    const summary = summaryCsv(groups, fountains, CAL, false).trim().split('\r\n')
    expect(summary).toHaveLength(1 + groups.length * 16)
    const hard = summary.find((l) => l.startsWith('F1,Curry,First-draw') && l.includes('Total Hardness'))!.split(',')
    expect(hard.slice(3, 13)).toEqual(['2026-11-23; 2026-11-30', 'Total Hardness', 'ppm', '4', '3', '1', '65', `${Math.round(Math.sqrt(4850 / 2))}`, '25', '120'])
    const cuRow = summary.find((l) => l.startsWith('F1,Curry,First-draw') && l.includes('Copper'))!.split(',')
    expect(cuRow[16]).toBe('0 to 1')
  })
})

describe('meanAndSd', () => {
  it('gives the mean and SD the same decimals, dropping only zeros both share', () => {
    expect(meanAndSd(1.4, 1.98, 1)).toEqual(['1.4', '2.0'])
    expect(meanAndSd(0, 0, 2)).toEqual(['0', '0'])
    expect(meanAndSd(0.03, 0.02, 2)).toEqual(['0.03', '0.02'])
    expect(meanAndSd(2.5, 0.1, 2)).toEqual(['2.5', '0.1'])
    expect(meanAndSd(6.04, 0.02, 1, false)).toEqual(['6.0', '0.0'])
  })
})

describe('csvCell', () => {
  it('quotes what needs quoting and defuses formulas', () => {
    expect(csvCell('Curry Student Center')).toBe('Curry Student Center')
    expect(csvCell('Snell, 2nd floor')).toBe('"Snell, 2nd floor"')
    expect(csvCell('the "old" one')).toBe('"the ""old"" one"')
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(csvCell(-0.5)).toBe('-0.5')
    expect(csvCell(null)).toBe('')
  })
})
