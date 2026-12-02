/** Chart definition, calibration editing, block order, and calibration files. */
import { describe, expect, it } from 'vitest'
import { BLOCK_COUNT, CHART, blockName, valueLabel } from '../../src/chart/definition'
import {
  emptyCalibration,
  inKitRange,
  neighborDeltas,
  progress,
  reconcile,
  stepBlock,
  stepRow,
  withBlock,
  withKitRange,
} from '../../src/calibration/calibration'
import { bottleTheta, flatZone, orderedEdges } from '../../src/calibration/geometry'
import { calibrationFilename, parseCalibration, serializeCalibration } from '../../src/calibration/io'
import { fakeSample } from '../helpers'

describe('chart definition', () => {
  it('has the 16 rows in strip order with 97 blocks', () => {
    expect(CHART.map((r) => r.name)).toEqual([
      'Total Hardness',
      'Free Chlorine',
      'Iron',
      'Mercury',
      'Total Chlorine',
      'Copper',
      'Lead',
      'Zinc',
      'Manganese',
      'QAC/QUAT',
      'Fluoride',
      'Sodium Chloride',
      'Hydrogen Sulfide',
      'Total Alkalinity',
      'Carbonate',
      'pH',
    ])
    expect(BLOCK_COUNT).toBe(97)
    for (const r of CHART) expect([...r.values].sort((a, b) => a - b)).toEqual(r.values)
  })

  it('labels blocks the way the chart prints them', () => {
    const copper = CHART.find((r) => r.key === 'copper')!
    const ph = CHART.find((r) => r.key === 'ph')!
    expect(valueLabel(copper, 4)).toBe('10+')
    expect(valueLabel(ph, 0)).toBe('6.0')
    expect(blockName(ph, 1)).toBe('pH 6.4')
    expect(blockName(CHART[2], 3)).toBe('Iron 25 ppm')
  })
})

describe('bottle geometry', () => {
  const e = { left: 560, right: 890 }
  it('turns a column into an angle around the bottle', () => {
    expect(bottleTheta(725, e)).toBeCloseTo(0, 9)
    expect(bottleTheta(725 + 165 / 2, e)).toBeCloseTo(30, 9)
    expect(bottleTheta(560, e)).toBeCloseTo(-90, 9)
    expect(bottleTheta(2000, e)).toBeCloseTo(90, 9)
    expect(bottleTheta(10, { left: 5, right: 5 })).toBeNaN()
  })
  it('finds the ±30° flat zone and orders clicked edges', () => {
    const [a, b] = flatZone(e)
    expect(a).toBeCloseTo(725 - 82.5, 9)
    expect(b).toBeCloseTo(725 + 82.5, 9)
    expect(orderedEdges(890, 560)).toEqual(e)
    expect(orderedEdges(100, 105)).toBeNull()
  })
})

describe('calibration edits', () => {
  it('starts empty and counts progress', () => {
    const cal = emptyCalibration('2026-12-02T00:00:00Z')
    expect(cal.rows).toHaveLength(16)
    expect(progress(cal)).toEqual({ done: 0, total: 97 })
    const c2 = withBlock(cal, { row: 2, index: 1 }, fakeSample(5, [80, 20, 25]), '2026-12-02T01:00:00Z')
    expect(progress(c2)).toEqual({ done: 1, total: 97 })
    expect(c2.updatedAt).toBe('2026-12-02T01:00:00Z')
    expect(cal.rows[2].blocks[1]).toBeNull() // original untouched
    expect(progress(withBlock(c2, { row: 2, index: 1 }, null))).toEqual({ done: 0, total: 97 })
  })

  it('measures ΔE00 between neighbouring blocks', () => {
    let cal = emptyCalibration()
    cal = withBlock(cal, { row: 0, index: 0 }, fakeSample(0, [60, -10, -5]))
    cal = withBlock(cal, { row: 0, index: 1 }, fakeSample(25, [60, -10, -5]))
    cal = withBlock(cal, { row: 0, index: 3 }, fakeSample(120, [40, 20, -30]))
    const d = neighborDeltas(cal.rows[0])
    expect(d).toHaveLength(5)
    expect(d[0]).toBe(0)
    expect(d[1]).toBeNull()
    expect(d[2]).toBeNull()
  })

  it('sets and checks kit ranges', () => {
    const cal = withKitRange(emptyCalibration(), 15, { min: 6.4, max: 8.2 })
    expect(inKitRange(cal.rows[15], 7.2)).toBe(true)
    expect(inKitRange(cal.rows[15], 9.0)).toBe(false)
    expect(inKitRange(cal.rows[0], 25)).toBeNull()
  })

  it('steps down columns (how a round bottle is photographed) and across rows', () => {
    const cal = emptyCalibration()
    expect(stepBlock(cal, { row: 0, index: 0 }, 'column', 1)).toEqual({ row: 1, index: 0 })
    expect(stepBlock(cal, { row: 15, index: 0 }, 'column', 1)).toEqual({ row: 0, index: 1 })
    // Mercury (row 3) has 5 blocks, so column 5 skips it
    expect(stepBlock(cal, { row: 2, index: 5 }, 'column', 1)).toEqual({ row: 4, index: 5 })
    // Iron is the only row with an 8th block; after it the order wraps
    expect(stepBlock(cal, { row: 2, index: 7 }, 'column', 1)).toEqual({ row: 0, index: 0 })
    expect(stepBlock(cal, { row: 0, index: 0 }, 'column', -1)).toEqual({ row: 2, index: 7 })
    expect(stepBlock(cal, { row: 0, index: 5 }, 'row', 1)).toEqual({ row: 1, index: 0 })
    expect(stepBlock(cal, { row: 1, index: 0 }, 'row', -1)).toEqual({ row: 0, index: 5 })
    expect(stepRow(cal, { row: 2, index: 7 }, 1)).toEqual({ row: 3, index: 4 })
    expect(stepRow(cal, { row: 0, index: 2 }, -1)).toEqual({ row: 15, index: 2 })
  })

  it('reconciles with a changed chart, keeping what still matches', () => {
    let cal = emptyCalibration()
    cal = withBlock(cal, { row: 6, index: 1 }, fakeSample(20, [70, 10, 60]))
    cal = withBlock(cal, { row: 6, index: 2 }, fakeSample(50, [65, 20, 60]))
    cal = withKitRange(cal, 6, { min: 0, max: 0 })
    const changed = CHART.map((r) => (r.key === 'lead' ? { ...r, values: [0, 20, 40, 100, 200, 500] } : r))
    const { cal: out, dropped } = reconcile(cal, changed)
    expect(out.rows[6].values).toEqual([0, 20, 40, 100, 200, 500])
    expect(out.rows[6].blocks[1]?.value).toBe(20)
    expect(out.rows[6].blocks[2]).toBeNull()
    expect(out.rows[6].kitRange).toEqual({ min: 0, max: 0 })
    expect(dropped).toEqual(['Lead 50'])
  })
})

describe('calibration files', () => {
  it('round-trips through JSON', () => {
    let cal = emptyCalibration('2026-12-02T00:00:00Z')
    cal = withBlock(cal, { row: 15, index: 1 }, fakeSample(6.4, [70, 30, 70]), '2026-12-02T02:00:00Z')
    cal = withKitRange(cal, 15, { min: 6.4, max: 8.2 }, '2026-12-02T02:00:00Z')
    const text = serializeCalibration(cal, 'test')
    expect(JSON.parse(text).app).toBe('Proper Water test')
    const { cal: back, dropped } = parseCalibration(text)
    expect(dropped).toEqual([])
    expect(back).toEqual(cal)
  })

  it('rejects files that are not calibrations, with a readable reason', () => {
    expect(() => parseCalibration('not json')).toThrow(/valid JSON/)
    expect(() => parseCalibration('{"format":"something-else"}')).toThrow(/isn't a Proper Water calibration/)
    expect(() => parseCalibration('{"format":"proper-water-calibration","version":2,"rows":[]}')).toThrow(/version 2/)
    const cal = emptyCalibration()
    const broken = JSON.parse(serializeCalibration(cal))
    broken.rows[0].blocks = [null]
    expect(() => parseCalibration(JSON.stringify(broken))).toThrow(/don't line up/)
    const badSample = JSON.parse(serializeCalibration(withBlock(cal, { row: 0, index: 0 }, fakeSample(0, [1, 2, 3]))))
    badSample.rows[0].blocks[0].lab = [1, 2]
    expect(() => parseCalibration(JSON.stringify(badSample))).toThrow(/lab should be three numbers/)
  })

  it('names files by date', () => {
    expect(calibrationFilename(new Date('2026-12-02T12:00:00Z'))).toBe('proper-water-calibration-2026-12-02.json')
  })
})
