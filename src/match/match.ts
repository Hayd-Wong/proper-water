/**
 * Reading a pad's value off its row of the chart.
 *
 * The pad's white-corrected color is compared with the row's sampled blocks by CIEDE2000.
 *   1. Take the nearest block, a.
 *   2. For each neighbor b of a (the next sampled block either side), project the pad's color p
 *      onto the line from a to b in CIELAB:  t = (p − a)·(b − a) / |b − a|², clamped to 0–1,
 *      and keep the neighbor whose line the pad comes closest to (ΔE00 from p to a + t(b − a)).
 *   3. The value is v_a + t (v_b − v_a): linear between the two blocks.
 * Only neighbors are used, so a pad halfway between the 0 and 50 blocks can't read 25 when the
 * 25 block looks different. The match distance (ΔE00 from the pad to the point on the line) says
 * how much to trust the reading: a printed chart and a wet pad never match exactly, so there are
 * limits for "uncertain" and "off the chart" (see MATCH_LIMITS).
 */

import type { ChartRowDef } from '../chart/definition'
import { DELTA_SAME } from '../calibration/calibration'
import type { CalRow, KitRange } from '../calibration/types'
import { deltaE2000 } from '../color/deltaE'
import type { Vec3 } from '../color/spaces'
import type { PadReading } from '../strips/pads'

export type MatchFlag =
  /** The match distance is large: the value is a rough guess. */
  | 'uncertain'
  /** The pad matches no block well at all: wrong pad, a stain, or the wrong strip. */
  | 'off-chart'
  /** The two blocks it falls between look nearly alike, or another block is as close. */
  | 'unresolved'
  /** Outside the kit's acceptable range (the chart's black box). */
  | 'outside-kit'
  /** Blocks are missing from the calibration around this value. */
  | 'chart-gap'
  /** The blocks it was read against carry calibration warnings. */
  | 'chart-warning'
  // From the pad's measurement:
  | 'clipped'
  | 'uncorrected'
  | 'white-plastic'

export interface Match {
  value: number
  /** For display: "25", "0.005", "7.2", "10+". */
  text: string
  /** The nearest block, and the neighbor the value is interpolated toward (null if none). */
  nearest: number
  toward: number | null
  /** 0 at the nearest block, 1 at the neighbor. */
  t: number
  /** The matched point on the chart (CIELAB): the nearest block, or between it and the neighbor. */
  point: Vec3
  /** ΔE00 from the pad to the matched point on the chart. */
  deltaE: number
  flags: MatchFlag[]
}

/**
 * ΔE00 limits for the match distance. Provisional: the first session's photos (23 Nov) were
 * overexposed (171 of 240 pads clipped) and had no paper strip, so they can't settle them.
 *   uncertain  6: a plainly visible difference, about ¾ of the typical step between neighboring
 *                 blocks (median 8.0 ΔE00 on the calibrated chart). The best-measured pads that
 *                 session (unclipped, near-white) matched at median 3.9, 83 % within 6.
 *   offChart  15: about two blocks' steps away from the whole row: a wrong pad, a stain, a
 *                 badly clipped pad (54 % of clipped colored pads that session) or the wrong strip.
 * Check them against well-exposed photos with a paper strip (README, "Reading values").
 */
export const MATCH_LIMITS = { uncertain: 6, offChart: 15 } as const
/** Two neighbouring blocks closer than this can't be told apart (as in the calibration grid). */
export const UNRESOLVED_STEP = DELTA_SAME
/** Another, non-neighbouring block within this ΔE00 of the best match makes the reading ambiguous. */
export const AMBIGUOUS_MARGIN = 1

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/**
 * A reading in a sensible number of decimals: to about a tenth of the chart's step where it was
 * read (Alkalinity between 0 and 40 reads "12", Mercury between 0.002 and 0.005 reads "0.0031"),
 * or the row's own setting. Without a step, by the value's size.
 */
export function formatReading(def: Pick<ChartRowDef, 'values' | 'decimals' | 'openTop'>, value: number, step?: number): string {
  const top = def.values[def.values.length - 1]
  if (def.openTop && value >= top) return `${top}+`
  if (def.decimals !== undefined) return value.toFixed(def.decimals)
  if (value === 0) return '0'
  const a = Math.abs(value)
  const d = step && step > 0 ? readingDecimals(step) : a < 0.1 ? 3 : a < 1 ? 2 : a < 10 ? 1 : 0
  return String(Number(value.toFixed(d)))
}

/** Decimals for about a tenth of a chart step: step 40 → 0, step 5 → 1, step 0.003 → 4. */
export function readingDecimals(step: number): number {
  return Math.max(0, Math.ceil(-Math.log10(step)) + 1)
}

/** The chart's step at a value: the gap between the two chart values around it (the end gap outside them). */
export function stepAround(values: readonly number[], v: number): number {
  if (values.length < 2) return 0
  let i = 0
  while (i < values.length - 2 && v > values[i + 1]) i++
  return values[i + 1] - values[i]
}

/**
 * Outside the kit's range (the black box on the chart): nearer a block outside the box than the
 * box's edge block, as you'd call it by eye. A pad a shade off the 0 block doesn't fail a "0 only"
 * range; one past halfway to the next block does.
 */
export function outsideKit(values: readonly number[], range: KitRange, value: number): boolean {
  const lo = values.indexOf(range.min)
  const hi = values.indexOf(range.max)
  if (lo > 0 && value < (values[lo - 1] + range.min) / 2) return true
  if (hi >= 0 && hi < values.length - 1 && value > (range.max + values[hi + 1]) / 2) return true
  return false
}

/** The chart's step at a block: the gap to its nearer neighbouring value. */
function stepAt(values: readonly number[], i: number): number {
  const gaps = [values[i + 1] - values[i], values[i] - values[i - 1]].filter((g) => Number.isFinite(g) && g > 0)
  return gaps.length ? Math.min(...gaps) : 0
}

/** Match a pad's corrected color against one chart row. Null when the row has no sampled blocks. */
export function matchRow(lab: Vec3, row: Pick<CalRow, 'values' | 'blocks' | 'kitRange'>, def: Pick<ChartRowDef, 'values' | 'decimals' | 'openTop'>): Match | null {
  const sampled = row.blocks.flatMap((b, i) => (b ? [{ i, lab: b.lab, value: row.values[i], warned: b.warnings.length > 0 }] : []))
  if (!sampled.length) return null
  const dists = sampled.map((s) => deltaE2000(lab, s.lab))
  let n = 0
  for (let k = 1; k < sampled.length; k++) if (dists[k] < dists[n]) n = k
  const a = sampled[n]

  // The neighbor whose line the pad lies closest to.
  let best = { k: -1, t: 0, d: dists[n], q: a.lab }
  for (const k of [n - 1, n + 1]) {
    if (k < 0 || k >= sampled.length) continue
    const ab = sub(sampled[k].lab, a.lab)
    const len2 = dot(ab, ab)
    const t = len2 > 0 ? Math.min(1, Math.max(0, dot(sub(lab, a.lab), ab) / len2)) : 0
    const q: Vec3 = [a.lab[0] + t * ab[0], a.lab[1] + t * ab[1], a.lab[2] + t * ab[2]]
    const d = deltaE2000(lab, q)
    if (d < best.d - 1e-9 || (best.k < 0 && t > 0)) best = { k, t, d, q }
  }
  const b = best.k >= 0 ? sampled[best.k] : null
  const t = b ? best.t : 0
  const value = b ? a.value + t * (b.value - a.value) : a.value

  const flags: MatchFlag[] = []
  if (best.d > MATCH_LIMITS.offChart) flags.push('off-chart')
  else if (best.d > MATCH_LIMITS.uncertain) flags.push('uncertain')
  // The nearest block has a neighbor it can hardly be told from (so a reading at or near it could
  // be either), or a block further along the row matches about as well.
  const twin = [n - 1, n + 1].some((k) => k >= 0 && k < sampled.length && deltaE2000(a.lab, sampled[k].lab) < UNRESOLVED_STEP)
  const rival = sampled.some((_, k) => k !== n && k !== n - 1 && k !== n + 1 && dists[k] < dists[n] + AMBIGUOUS_MARGIN)
  if (twin || rival) flags.push('unresolved')
  if (row.kitRange && outsideKit(row.values, row.kitRange, value)) flags.push('outside-kit')
  // Read across an unsampled block, or sitting at a block whose neighbour wasn't sampled.
  const missingNext = (a.i > 0 && !row.blocks[a.i - 1]) || (a.i < row.blocks.length - 1 && !row.blocks[a.i + 1])
  const gap = sampled.length < 2 || (b !== null && t > 0 && Math.abs(b.i - a.i) > 1) || ((b === null || t === 0) && missingNext)
  if (gap) flags.push('chart-gap')
  if (a.warned || (b && t > 0.25 && b.warned)) flags.push('chart-warning')
  const step = b && t > 0 ? Math.abs(b.value - a.value) : stepAt(row.values, a.i)
  return { value, text: formatReading(def, value, step), nearest: a.i, toward: b && t > 0 ? b.i : null, t, point: b ? best.q : a.lab, deltaE: best.d, flags }
}

/** Match a measured pad, carrying its measurement's caveats over to the reading. */
export function matchPad(pad: Pick<PadReading, 'lab' | 'warnings'>, row: Pick<CalRow, 'values' | 'blocks' | 'kitRange'>, def: Pick<ChartRowDef, 'values' | 'decimals' | 'openTop'>): Match | null {
  const m = matchRow(pad.lab, row, def)
  if (!m) return null
  if (pad.warnings.includes('clipped')) m.flags.push('clipped')
  if (pad.warnings.includes('uncorrected')) m.flags.push('uncorrected')
  if (pad.warnings.includes('white-plastic')) m.flags.push('white-plastic')
  return m
}
