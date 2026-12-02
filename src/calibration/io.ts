/** Calibration files: export to JSON and read them back with checks. */

import { WORKING_SPACES, type Vec3, type WorkingSpace } from '../color/spaces'
import { KIT_NAME, nowIso, reconcile } from './calibration'
import { BLOCK_WARNINGS, type BlockSample, type BlockWarning, type Calibration, type CalRow, type KitRange } from './types'

export function calibrationFilename(d = new Date()): string {
  const day = d.toISOString().slice(0, 10)
  return `proper-water-calibration-${day}.json`
}

export function serializeCalibration(cal: Calibration, appVersion = ''): string {
  return JSON.stringify({ ...cal, exportedAt: nowIso(), app: `Proper Water ${appVersion}`.trim() }, null, 2)
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function vec3(v: unknown, what: string): Vec3 {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(isNum)) throw new Error(`${what} should be three numbers.`)
  return [v[0], v[1], v[2]]
}

function num(v: unknown, what: string): number {
  if (!isNum(v)) throw new Error(`${what} should be a number.`)
  return v
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v : fallback
}

function sample(s: unknown, where: string): BlockSample {
  if (!isObj(s)) throw new Error(`${where} is not a block sample.`)
  const space = s.space as WorkingSpace
  if (!WORKING_SPACES.includes(space)) throw new Error(`${where}: unknown color space "${String(s.space)}".`)
  const warnings = Array.isArray(s.warnings)
    ? (s.warnings.filter((w) => BLOCK_WARNINGS.includes(w as BlockWarning)) as BlockWarning[])
    : []
  return {
    value: num(s.value, `${where} value`),
    lab: vec3(s.lab, `${where} lab`),
    labRaw: vec3(s.labRaw, `${where} labRaw`),
    linear: vec3(s.linear, `${where} linear`),
    white: vec3(s.white, `${where} white`),
    space,
    pixels: num(s.pixels, `${where} pixels`),
    kept: num(s.kept, `${where} kept`),
    spread: num(s.spread, `${where} spread`),
    clipped: num(s.clipped, `${where} clipped`),
    whitePixels: num(s.whitePixels, `${where} whitePixels`),
    whiteSpread: isNum(s.whiteSpread) ? s.whiteSpread : NaN,
    whiteFrom: s.whiteFrom === 'above' || s.whiteFrom === 'below' ? s.whiteFrom : 'both',
    theta: isNum(s.theta) ? s.theta : null,
    warnings,
    photoId: str(s.photoId, ''),
    photoName: str(s.photoName, ''),
    x: num(s.x, `${where} x`),
    y: num(s.y, `${where} y`),
    blockSize: num(s.blockSize, `${where} blockSize`),
    sampledAt: str(s.sampledAt, ''),
  }
}

function row(r: unknown, i: number): CalRow {
  const where = `Row ${i + 1}`
  if (!isObj(r) || typeof r.key !== 'string' || !Array.isArray(r.values) || !Array.isArray(r.blocks)) {
    throw new Error(`${where} of the file is malformed.`)
  }
  if (!r.values.every(isNum) || r.blocks.length !== r.values.length) throw new Error(`${where} has values and blocks that don't line up.`)
  const values = r.values as number[]
  const name = str(r.name, r.key)
  let kitRange: KitRange | null = null
  if (isObj(r.kitRange)) kitRange = { min: num(r.kitRange.min, `${where} kit range`), max: num(r.kitRange.max, `${where} kit range`) }
  const blocks = r.blocks.map((b, j) => (b === null ? null : sample(b, `${name} ${values[j]}`)))
  return { key: r.key, name, unit: str(r.unit, ''), values, kitRange, blocks }
}

/** Parse a calibration file. Throws an Error with a readable message if it isn't one. */
export function parseCalibration(text: string): { cal: Calibration; dropped: string[] } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error("That file isn't valid JSON.")
  }
  if (!isObj(raw) || raw.format !== 'proper-water-calibration') {
    throw new Error("That file isn't a Proper Water calibration (its format field is missing or different).")
  }
  if (raw.version !== 1) throw new Error(`That calibration file is version ${String(raw.version)}; this app reads version 1.`)
  if (!Array.isArray(raw.rows)) throw new Error('That calibration file has no rows.')
  const cal: Calibration = {
    format: 'proper-water-calibration',
    version: 1,
    kit: str(raw.kit, KIT_NAME),
    createdAt: str(raw.createdAt, nowIso()),
    updatedAt: str(raw.updatedAt, nowIso()),
    rows: raw.rows.map(row),
  }
  return reconcile(cal)
}
