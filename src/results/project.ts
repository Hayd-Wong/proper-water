/**
 * Project files: what the group needs to see the results elsewhere. They hold the fountain list,
 * the chart calibration, and each strip photo's labels, pad placement and readings, with a small
 * thumbnail. The full photos are left out, so they stay on the computer they were added on;
 * adding the same original file later links it back (photos are matched by the SHA-256 of their
 * contents). Bottle photos are left out too: the calibration carries their block colors.
 */

import { parseCalibration } from '../calibration/io'
import type { Calibration } from '../calibration/types'
import { WORKING_SPACES, type Vec3, type WorkingSpace } from '../color/spaces'
import type { PadRecord } from '../db/db'
import type { PadLadder, Pt } from '../strips/detect'
import { SAMPLE_TYPES, type Fountain, type SampleType, type StripLabels } from '../strips/labels'
import { PAD_WARNINGS, type PadReading, type PadWarning, type WhitePoint } from '../strips/pads'
import { isDay, type TakenAt } from '../strips/time'

export const PROJECT_FORMAT = 'proper-water-project'

/** A strip photo without its original file. */
export interface ProjectPhoto {
  id: string
  name: string
  type: string
  size: number
  lastModified: number
  addedAt: string
  width: number
  height: number
  sourceSpace: WorkingSpace
  taken: TakenAt | null
  /** JPEG thumbnail, as a data URL. */
  thumb: string
}

export interface ProjectContents {
  fountains: Fountain[]
  calibration: Calibration | null
  photos: ProjectPhoto[]
  labels: StripLabels[]
  pads: PadRecord[]
}

export interface ProjectFile extends ProjectContents {
  format: typeof PROJECT_FORMAT
  version: 1
  app: string
  exportedAt: string
}

export function projectFilename(d = new Date()): string {
  return `proper-water-project-${d.toISOString().slice(0, 10)}.json`
}

export function serializeProject(c: ProjectContents, appVersion = '', now = new Date()): string {
  const file: ProjectFile = {
    format: PROJECT_FORMAT,
    version: 1,
    app: `Proper Water ${appVersion}`.trim(),
    exportedAt: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    ...c,
  }
  return JSON.stringify(file)
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isPt = (v: unknown): v is Pt => isObj(v) && isNum(v.x) && isNum(v.y)
const isVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(isNum)
const ID = /^[0-9a-f]{64}$/

function bad(what: string): never {
  throw new Error(`That project file is damaged: ${what}.`)
}

function fountain(v: unknown): Fountain | null {
  if (!isObj(v) || !isStr(v.code) || !v.code.trim()) return null
  return { code: v.code.trim(), building: isStr(v.building) ? v.building : '', note: isStr(v.note) ? v.note : '' }
}

function photo(v: unknown, i: number): ProjectPhoto {
  if (!isObj(v) || !isStr(v.id) || !ID.test(v.id) || !isStr(v.name)) bad(`photo ${i + 1} has no proper id or name`)
  if (!isStr(v.thumb) || !v.thumb.startsWith('data:image/')) bad(`${v.name} has no thumbnail`)
  if (!isNum(v.width) || !isNum(v.height)) bad(`${v.name} has no size`)
  const space = v.sourceSpace as WorkingSpace
  if (!WORKING_SPACES.includes(space)) bad(`${v.name} has an unknown color space`)
  const t = v.taken
  const taken: TakenAt | null =
    isObj(t) && isStr(t.local) ? { local: t.local, offset: isStr(t.offset) ? t.offset : null, source: t.source === 'exif' ? 'exif' : 'file' } : null
  return {
    id: v.id,
    name: v.name,
    type: isStr(v.type) ? v.type : '',
    size: isNum(v.size) ? v.size : 0,
    lastModified: isNum(v.lastModified) ? v.lastModified : 0,
    addedAt: isStr(v.addedAt) ? v.addedAt : '',
    width: v.width,
    height: v.height,
    sourceSpace: space,
    taken,
    thumb: v.thumb,
  }
}

function labels(v: unknown): StripLabels | null {
  if (!isObj(v) || !isStr(v.id)) return null
  return {
    id: v.id,
    fountain: isStr(v.fountain) && v.fountain.trim() ? v.fountain.trim() : null,
    sampleType: SAMPLE_TYPES.includes(v.sampleType as SampleType) ? (v.sampleType as SampleType) : null,
    testDay: isStr(v.testDay) && isDay(v.testDay) ? v.testDay : null,
    strip: isNum(v.strip) && Number.isInteger(v.strip) && v.strip > 0 ? v.strip : null,
  }
}

function reading(v: unknown, where: string): PadReading {
  if (!isObj(v) || !isVec3(v.lab) || !isVec3(v.labRaw) || !Array.isArray(v.warnings)) bad(`${where} isn't a pad reading`)
  return { ...(v as unknown as PadReading), warnings: v.warnings.filter((w) => PAD_WARNINGS.includes(w as PadWarning)) as PadWarning[] }
}

function pads(v: unknown, name: string): PadRecord {
  if (!isObj(v) || !isStr(v.id)) bad(`a pad record has no photo id`)
  const l = v.ladder
  if (!isObj(l) || !isPt(l.first) || !isPt(l.last) || !isNum(l.size)) bad(`${name}'s pad placement is missing`)
  if (!Array.isArray(v.readings) || !(v.readings.length === 0 || v.readings.length === 16)) bad(`${name} doesn't have 16 pad readings`)
  return {
    id: v.id,
    ladder: { first: l.first, last: l.last, size: l.size } as PadLadder,
    nudges: Array.isArray(v.nudges) ? v.nudges.map((n) => (isPt(n) ? n : null)) : [],
    whitePoints: Array.isArray(v.whitePoints) ? (v.whitePoints.filter(isPt) as WhitePoint[]) : [],
    detection: isObj(v.detection) ? (v.detection as unknown as PadRecord['detection']) : null,
    edited: v.edited === true,
    readings: v.readings.map((r, k) => reading(r, `${name} pad ${k + 1}`)),
    updatedAt: isStr(v.updatedAt) ? v.updatedAt : '',
  }
}

/** Read a project file. Throws an Error with a readable message if it isn't one. */
export function parseProject(text: string): ProjectFile {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error("That file isn't valid JSON.")
  }
  if (isObj(raw) && raw.format === 'proper-water-calibration') {
    throw new Error("That's a calibration file. Load it on the Calibrate page (Import JSON).")
  }
  if (!isObj(raw) || raw.format !== PROJECT_FORMAT) throw new Error("That file isn't a Proper Water project file.")
  if (raw.version !== 1) throw new Error(`That project file is version ${String(raw.version)}; this app reads version 1.`)
  if (!Array.isArray(raw.photos) || !Array.isArray(raw.labels) || !Array.isArray(raw.pads)) bad('its photo, label or pad list is missing')
  const photos = raw.photos.map(photo)
  const names = new Map(photos.map((p) => [p.id, p.name]))
  // Labels and pads only for photos in the file.
  const labelRows = raw.labels.map(labels).filter((l): l is StripLabels => l !== null && names.has(l.id))
  const padRows = raw.pads
    .filter((p) => isObj(p) && isStr(p.id) && names.has(p.id))
    .map((p) => pads(p, names.get((p as Obj).id as string)!))
  const fountains = Array.isArray(raw.fountains) ? raw.fountains.map(fountain).filter((f): f is Fountain => f !== null) : []
  let calibration: Calibration | null = null
  if (isObj(raw.calibration)) {
    try {
      calibration = parseCalibration(JSON.stringify(raw.calibration)).cal
    } catch (e) {
      bad(`its calibration doesn't read (${e instanceof Error ? e.message : String(e)})`)
    }
  }
  return {
    format: PROJECT_FORMAT,
    version: 1,
    app: isStr(raw.app) ? raw.app : '',
    exportedAt: isStr(raw.exportedAt) ? raw.exportedAt : '',
    fountains,
    calibration,
    photos,
    labels: labelRows,
    pads: padRows,
  }
}
