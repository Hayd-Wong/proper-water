/**
 * Step 5: one reading per strip, and mean ± SD per group.
 *
 * A strip is the photos labeled with the same fountain, sample type, test day and strip number:
 * its repeat shots. For each pad the shots' white-corrected colors are averaged first and the
 * mean color is read off the chart once, so shot-to-shot noise averages out before the chart
 * lookup. Groups are fountain × sample type, optionally split by test day, and n counts strips,
 * not photos. Readings that match no block ("off-chart") are left out of the mean and SD and
 * counted instead; rough ones stay in and are counted as flagged.
 */

import { CHART, type ChartRowDef } from '../chart/definition'
import type { Calibration, CalRow } from '../calibration/types'
import { deltaE2000 } from '../color/deltaE'
import type { Vec3 } from '../color/spaces'
import { mean, sampleSd } from '../lib/stats'
import { formatReading, matchPad, outsideKit, readingDecimals, stepAround, type Match } from '../match/match'
import { PAD_COUNT } from '../strips/detect'
import { SAMPLE_TYPES, byTaken, needsLabels, stripConflicts, type Fountain, type SampleType, type StripItem } from '../strips/labels'
import type { PadReading } from '../strips/pads'
import { QUALITY_FLAGS, type ReadingFlag } from './flags'

/**
 * Repeat shots of a strip agreed within ΔE00 ~1 per pad in the first session (median 0.5–1.1
 * per pair). Beyond this one of them is off: glare, a shadow, or a different exposure.
 */
export const MAX_SHOT_SPREAD = 3

export interface StripReading {
  match: Match
  /** Shots that had this pad measured. */
  shots: number
  /** Largest ΔE00 between two shots' colors of this pad (0 with one shot). */
  spread: number
  flags: ReadingFlag[]
}

export interface StripResult {
  /** fountain|sample|day|strip */
  key: string
  fountain: string
  sampleType: SampleType
  testDay: string
  strip: number
  /** The photos showing this strip, in the order taken. */
  shots: { id: string; name: string; taken: string }[]
  /** Pads 1–16; null where the chart row isn't calibrated or no shot has the pad measured. */
  readings: (StripReading | null)[]
}

/** Photos left out of the results, and why (photo ids). */
export interface Skipped {
  /** Missing a fountain, sample type or test day. */
  needsLabels: string[]
  /** Labeled but not numbered, so repeat shots can't be told from separate strips. */
  noNumber: string[]
  /** Numbered as the same strip but not taken together: probably a labeling slip. */
  conflicts: string[]
  /** No pads measured on any of the strip's photos. */
  noPads: string[]
}

const cmpCode = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

/** Average a pad's shots and read the mean color off its chart row. */
export function combineShots(shots: readonly Pick<PadReading, 'lab' | 'warnings'>[], row: CalRow, def: ChartRowDef): StripReading | null {
  if (!shots.length) return null
  const lab = [0, 1, 2].map((c) => mean(shots.map((s) => s.lab[c]))) as Vec3
  const warnings = [...new Set(shots.flatMap((s) => s.warnings))]
  const match = matchPad({ lab, warnings }, row, def)
  if (!match) return null
  let spread = 0
  for (let i = 0; i < shots.length; i++) for (let j = i + 1; j < shots.length; j++) spread = Math.max(spread, deltaE2000(shots[i].lab, shots[j].lab))
  const flags: ReadingFlag[] = [...match.flags]
  if (warnings.includes('uneven')) flags.push('uneven')
  if (spread > MAX_SHOT_SPREAD) flags.push('shots-differ')
  return { match, shots: shots.length, spread, flags }
}

/** One result per labeled, numbered strip, from its photos' pad readings. */
export function buildStrips(
  items: readonly StripItem[],
  pads: ReadonlyMap<string, readonly PadReading[]>,
  cal: Calibration | null,
): { strips: StripResult[]; skipped: Skipped } {
  const skipped: Skipped = { needsLabels: [], noNumber: [], conflicts: [], noPads: [] }
  const conflicts = stripConflicts(items)
  const byKey = new Map<string, StripItem[]>()
  for (const it of items) {
    const l = it.labels
    if (needsLabels(l)) skipped.needsLabels.push(it.id)
    else if (l.strip === null) skipped.noNumber.push(it.id)
    else if (conflicts.has(it.id)) skipped.conflicts.push(it.id)
    else {
      const key = `${l.fountain}|${l.sampleType}|${l.testDay}|${l.strip}`
      const list = byKey.get(key)
      if (list) list.push(it)
      else byKey.set(key, [it])
    }
  }
  const strips: StripResult[] = []
  for (const [key, list] of byKey) {
    const shots = [...list].sort(byTaken)
    if (!shots.some((it) => (pads.get(it.id)?.length ?? 0) > 0)) {
      skipped.noPads.push(...shots.map((it) => it.id))
      continue
    }
    const l = shots[0].labels
    const readings = Array.from({ length: PAD_COUNT }, (_, k) => {
      const row = cal?.rows[k]
      if (!row) return null
      const measured = shots.flatMap((it) => {
        const r = pads.get(it.id)?.[k]
        return r ? [r] : []
      })
      return combineShots(measured, row, CHART[k])
    })
    strips.push({
      key,
      fountain: l.fountain!,
      sampleType: l.sampleType!,
      testDay: l.testDay!,
      strip: l.strip!,
      shots: shots.map((it) => ({ id: it.id, name: it.name, taken: it.taken })),
      readings,
    })
  }
  strips.sort(
    (a, b) =>
      cmpCode(a.fountain, b.fountain) ||
      SAMPLE_TYPES.indexOf(a.sampleType) - SAMPLE_TYPES.indexOf(b.sampleType) ||
      a.testDay.localeCompare(b.testDay) ||
      a.strip - b.strip,
  )
  return { strips, skipped }
}

export interface ParamSummary {
  /** Strips with a reading for this test. */
  strips: number
  /** Readings in the mean and SD: the strips minus those left out. */
  n: number
  /** Readings that matched no block, left out of the mean and SD. */
  leftOut: number
  mean: number | null
  /** Sample SD (n − 1); null for fewer than 2 readings. */
  sd: number | null
  min: number | null
  max: number | null
  /** Decimals the mean and SD are shown with (about a tenth of the chart's step there). */
  decimals: number
  /** For display: "25", "≥ 10"; "—" with no readings. */
  text: string
  sdText: string | null
  /** Some readings are at the chart's open top ("10+"), so the mean is a lower bound. */
  atLeast: boolean
  /** The mean is outside the kit's range (nearer a block outside the black box). */
  outside: boolean
  /** Readings in the mean that are outside the kit's range. */
  outsideCount: number
  /** Readings in the mean with a caveat about their quality (rough match, overexposed, …). */
  flagged: number
}

/**
 * Mean and SD to the same decimals ("1.4 ± 2.0", not "1.4 ± 2"), dropping only the trailing zeros
 * both share ("0 ± 0" rather than "0.00 ± 0.00") unless the row fixes its decimals (pH).
 */
export function meanAndSd(m: number, sd: number, decimals: number, trim = true): [string, string] {
  let a = m.toFixed(decimals)
  let b = sd.toFixed(decimals)
  if (trim) {
    while (a.includes('.') && b.includes('.') && a.endsWith('0') && b.endsWith('0')) {
      a = a.slice(0, -1)
      b = b.slice(0, -1)
    }
    if (a.endsWith('.') && b.endsWith('.')) {
      a = a.slice(0, -1)
      b = b.slice(0, -1)
    }
  }
  return [a, b]
}

export function summarize(readings: readonly (StripReading | null)[], row: CalRow | undefined, def: ChartRowDef): ParamSummary {
  const all = readings.filter((r): r is StripReading => r !== null)
  const used = all.filter((r) => !r.flags.includes('off-chart'))
  const values = used.map((r) => r.match.value)
  const n = values.length
  const m = n ? mean(values) : null
  const sd = n > 1 ? sampleSd(values) : null
  const top = def.values[def.values.length - 1]
  const atLeast = !!def.openTop && values.some((v) => v >= top)
  const step = stepAround(def.values, m ?? 0)
  const decimals = def.decimals ?? (step > 0 ? readingDecimals(step) : 2)
  let shown = m === null ? '—' : formatReading({ ...def, openTop: false }, m, step)
  let sdText: string | null = null
  if (m !== null && sd !== null) [shown, sdText] = meanAndSd(m, sd, decimals, def.decimals === undefined)
  return {
    strips: all.length,
    n,
    leftOut: all.length - n,
    mean: m,
    sd,
    min: n ? Math.min(...values) : null,
    max: n ? Math.max(...values) : null,
    decimals,
    text: atLeast ? `≥ ${shown}` : shown,
    sdText,
    atLeast,
    outside: m !== null && !!row?.kitRange && outsideKit(def.values, row.kitRange, m),
    outsideCount: used.filter((r) => r.flags.includes('outside-kit')).length,
    flagged: used.filter((r) => r.flags.some((f) => QUALITY_FLAGS.includes(f))).length,
  }
}

export interface ResultGroup {
  /** fountain|sample|day (day empty when pooled) */
  key: string
  fountain: string
  sampleType: SampleType
  /** Set when the results are split by day. */
  testDay: string | null
  /** The test days its strips come from. */
  days: string[]
  strips: StripResult[]
  /** One per chart row, pad 1 to 16. */
  params: ParamSummary[]
}

/** Strips grouped by fountain (in fountain-list order) and sample type, optionally split by day. */
export function groupResults(strips: readonly StripResult[], fountains: readonly Fountain[], cal: Calibration | null, opts: { byDay: boolean }): ResultGroup[] {
  const order = new Map(fountains.map((f, i) => [f.code, i]))
  const groups = new Map<string, { fountain: string; sampleType: SampleType; testDay: string | null; strips: StripResult[] }>()
  for (const s of strips) {
    const testDay = opts.byDay ? s.testDay : null
    const key = `${s.fountain}|${s.sampleType}|${testDay ?? ''}`
    const g = groups.get(key)
    if (g) g.strips.push(s)
    else groups.set(key, { fountain: s.fountain, sampleType: s.sampleType, testDay, strips: [s] })
  }
  const rank = (code: string) => order.get(code) ?? fountains.length
  return [...groups.entries()]
    .sort(
      ([, a], [, b]) =>
        rank(a.fountain) - rank(b.fountain) ||
        cmpCode(a.fountain, b.fountain) ||
        SAMPLE_TYPES.indexOf(a.sampleType) - SAMPLE_TYPES.indexOf(b.sampleType) ||
        (a.testDay ?? '').localeCompare(b.testDay ?? ''),
    )
    .map(([key, g]) => {
      const sorted = [...g.strips].sort((a, b) => a.testDay.localeCompare(b.testDay) || a.strip - b.strip)
      return {
        key,
        ...g,
        strips: sorted,
        days: [...new Set(sorted.map((s) => s.testDay))],
        params: CHART.map((def, k) => summarize(sorted.map((s) => s.readings[k]), cal?.rows[k], def)),
      }
    })
}
