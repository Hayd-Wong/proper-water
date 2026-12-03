/** Creating and editing a calibration. Every function returns a new object. */

import { deltaE2000 } from '../color/deltaE'
import { CHART, type ChartRowDef } from '../chart/definition'
import type { BlockSample, Calibration, CalRow, KitRange } from './types'

export const KIT_NAME = 'Bestprod 16-in-1 drinking water test strips'

export const nowIso = (): string => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')

export function emptyCalibration(now = nowIso()): Calibration {
  return {
    format: 'proper-water-calibration',
    version: 1,
    kit: KIT_NAME,
    createdAt: now,
    updatedAt: now,
    rows: CHART.map((r) => ({
      key: r.key,
      name: r.name,
      unit: r.unit,
      values: [...r.values],
      kitRange: null,
      blocks: r.values.map(() => null),
    })),
  }
}

/**
 * Line a calibration up with the chart definition (in case the definition changed, or the file
 * came from another copy of the app). Samples carry over by row key and value; anything that no
 * longer exists is dropped and listed.
 */
export function reconcile(cal: Calibration, chart: readonly ChartRowDef[] = CHART): { cal: Calibration; dropped: string[] } {
  const dropped: string[] = []
  const rows: CalRow[] = chart.map((def) => {
    const old = cal.rows.find((r) => r.key === def.key)
    const blocks = def.values.map((v) => {
      const i = old ? old.values.findIndex((ov) => ov === v) : -1
      return i >= 0 && old ? (old.blocks[i] ?? null) : null
    })
    if (old) {
      old.values.forEach((v, i) => {
        if (old.blocks[i] && !def.values.includes(v)) dropped.push(`${def.name} ${v}`)
      })
    }
    let kitRange = old?.kitRange ?? null
    if (kitRange && !(def.values.includes(kitRange.min) && def.values.includes(kitRange.max) && kitRange.min <= kitRange.max)) {
      dropped.push(`${def.name} kit range`)
      kitRange = null
    }
    return { key: def.key, name: def.name, unit: def.unit, values: [...def.values], kitRange, blocks }
  })
  for (const r of cal.rows) {
    if (!chart.some((d) => d.key === r.key) && r.blocks.some(Boolean)) dropped.push(`${r.name} (not on the chart any more)`)
  }
  return { cal: { ...cal, rows }, dropped }
}

/**
 * Neighboring blocks closer than these ΔE00 values are hard (amber) or very hard (red) to tell
 * apart: the calibration grid marks them, and a reading between a "very hard" pair is unresolved.
 */
export const DELTA_TIGHT = 5
export const DELTA_SAME = 2.5

export interface BlockRef {
  row: number
  index: number
}

export function withBlock(cal: Calibration, ref: BlockRef, sample: BlockSample | null, now = nowIso()): Calibration {
  const rows = cal.rows.map((r, i) =>
    i === ref.row ? { ...r, blocks: r.blocks.map((b, j) => (j === ref.index ? sample : b)) } : r,
  )
  return { ...cal, rows, updatedAt: now }
}

export function withKitRange(cal: Calibration, row: number, range: KitRange | null, now = nowIso()): Calibration {
  const rows = cal.rows.map((r, i) => (i === row ? { ...r, kitRange: range } : r))
  return { ...cal, rows, updatedAt: now }
}

/** ΔE00 between each pair of neighboring blocks (null where either isn't sampled). */
export function neighborDeltas(row: CalRow): (number | null)[] {
  const out: (number | null)[] = []
  for (let i = 1; i < row.blocks.length; i++) {
    const a = row.blocks[i - 1]
    const b = row.blocks[i]
    out.push(a && b ? deltaE2000(a.lab, b.lab) : null)
  }
  return out
}

export function progress(cal: Calibration): { done: number; total: number } {
  let done = 0
  let total = 0
  for (const r of cal.rows) {
    total += r.blocks.length
    done += r.blocks.filter(Boolean).length
  }
  return { done, total }
}

/**
 * The next (dir = 1) or previous (dir = −1) block, wrapping around.
 *   'row'     across each row, then on to the next row
 *   'column'  down each column, then on to the next column. On a round bottle a column of
 *             blocks faces the camera together, so this follows how the photos are taken.
 */
export function stepBlock(cal: Calibration, ref: BlockRef, order: 'row' | 'column', dir: 1 | -1): BlockRef {
  const lens = cal.rows.map((r) => r.values.length)
  const list: BlockRef[] = []
  if (order === 'row') {
    lens.forEach((n, row) => {
      for (let index = 0; index < n; index++) list.push({ row, index })
    })
  } else {
    const maxLen = Math.max(...lens)
    for (let index = 0; index < maxLen; index++) {
      lens.forEach((n, row) => {
        if (index < n) list.push({ row, index })
      })
    }
  }
  const at = list.findIndex((b) => b.row === ref.row && b.index === ref.index)
  const k = at < 0 ? 0 : (at + dir + list.length) % list.length
  return list[k]
}

/** The block in the row above or below, keeping the column where possible. */
export function stepRow(cal: Calibration, ref: BlockRef, dir: 1 | -1): BlockRef {
  const row = (ref.row + dir + cal.rows.length) % cal.rows.length
  return { row, index: Math.min(ref.index, cal.rows[row].values.length - 1) }
}

/** Is this value inside the row's kit range? (null when no range is set.) */
export function inKitRange(row: Pick<CalRow, 'kitRange'>, value: number): boolean | null {
  if (!row.kitRange) return null
  return value >= row.kitRange.min && value <= row.kitRange.max
}
