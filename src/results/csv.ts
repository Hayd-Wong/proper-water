/**
 * CSV files for spreadsheets: one row per strip, and one row per group and test. Readings are
 * given as shown in the app (to about a tenth of the chart's step), with their caveats in words.
 */

import { CHART, type ChartRowDef } from '../chart/definition'
import type { Calibration } from '../calibration/types'
import type { Match } from '../match/match'
import { SAMPLE_TYPE_NAME, type Fountain } from '../strips/labels'
import { FLAG_WORDS } from './flags'
import type { ResultGroup, StripResult } from './results'

type Cell = string | number | null | undefined

/** Byte-order mark, so Excel opens the file as UTF-8 (ΔE00, H₂S, CO₃). */
const BOM = '﻿'

export function csvCell(v: Cell): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  // Text a spreadsheet would run as a formula gets a leading apostrophe.
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(rows: readonly (readonly Cell[])[]): string {
  return BOM + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export function csvFilename(what: 'strips' | 'summary', d = new Date()): string {
  return `proper-water-${what}-${d.toISOString().slice(0, 10)}.csv`
}

const round = (v: number | null, d: number) => (v === null ? null : Number(v.toFixed(d)))
const label = (def: ChartRowDef) => (def.unit ? `${def.name} (${def.unit})` : def.name)
const building = (code: string, fountains: readonly Fountain[]) => fountains.find((f) => f.code === code)?.building ?? ''

/** A reading as the number shown: "10+" → 10 (its flags say it's at the top). */
function shownNumber(m: Match): number {
  return Number(m.text.replace(/\+$/, ''))
}

/** "0 to 3": a dash would turn into a date in Excel. */
function kitRangeCell(cal: Calibration | null, k: number): string {
  const r = cal?.rows[k]?.kitRange
  return r ? (r.min === r.max ? String(r.min) : `${r.min} to ${r.max}`) : ''
}

export function stripsCsv(strips: readonly StripResult[], fountains: readonly Fountain[]): string {
  const head: Cell[] = ['Fountain', 'Building', 'Sample', 'Test day', 'Strip', 'Shots', 'Photos']
  for (const def of CHART) head.push(label(def), `${def.name} ΔE00`, `${def.name} flags`)
  const rows = strips.map((s) => {
    const out: Cell[] = [s.fountain, building(s.fountain, fountains), SAMPLE_TYPE_NAME[s.sampleType], s.testDay, s.strip, s.shots.length, s.shots.map((p) => p.name).join(' ')]
    s.readings.forEach((r) => {
      if (!r) return out.push(null, null, null)
      const words = r.flags.map((f) => FLAG_WORDS[f])
      if (r.match.text.endsWith('+')) words.unshift('at or above the top block')
      out.push(shownNumber(r.match), round(r.match.deltaE, 1), words.join('; '))
    })
    return out
  })
  return toCsv([head, ...rows])
}

export function summaryCsv(groups: readonly ResultGroup[], fountains: readonly Fountain[], cal: Calibration | null, byDay: boolean): string {
  const head: Cell[] = [
    'Fountain',
    'Building',
    'Sample',
    byDay ? 'Test day' : 'Test days',
    'Test',
    'Unit',
    'Strips',
    'n (in mean)',
    'Left out (no match)',
    'Mean',
    'SD',
    'Min',
    'Max',
    'Mean is a lower bound',
    'Strips outside kit range',
    'Mean outside kit range',
    'Kit range',
    'Strips flagged',
  ]
  const rows: Cell[][] = []
  for (const g of groups) {
    g.params.forEach((p, k) => {
      const def = CHART[k]
      rows.push([
        g.fountain,
        building(g.fountain, fountains),
        SAMPLE_TYPE_NAME[g.sampleType],
        g.testDay ?? g.days.join('; '),
        def.name,
        def.unit,
        p.strips,
        p.n,
        p.leftOut,
        round(p.mean, p.decimals),
        round(p.sd, p.decimals),
        round(p.min, p.decimals),
        round(p.max, p.decimals),
        p.atLeast ? 'yes' : '',
        p.outsideCount,
        p.mean === null || !cal?.rows[k]?.kitRange ? '' : p.outside ? 'yes' : 'no',
        kitRangeCell(cal, k),
        p.flagged,
      ])
    })
  }
  return toCsv([head, ...rows])
}
