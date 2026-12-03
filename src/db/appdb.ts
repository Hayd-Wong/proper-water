/** The app's one database and the operations the pages use. */

import { emptyCalibration, reconcile } from '../calibration/calibration'
import type { Calibration } from '../calibration/types'
import { detectSourceSpace, isHeic, isImageFile, loadImage, makeThumbnail, releaseImage, sha256Hex } from '../image/decode'
import { readExifTime } from '../strips/exif'
import { DEFAULT_FOUNTAINS, emptyLabels, fountainCodeError, type Fountain, type LabelPatch, type StripLabels } from '../strips/labels'
import { dayOf, takenAtFor } from '../strips/time'
import { analyzeStrip } from '../strips/analyze'
import { CURRENT_CALIBRATION, FOUNTAINS_KEY, ProperWaterDB, type PadRecord, type PhotoKind, type PhotoRow } from './db'

/**
 * In development only, `?db=<name>` before the # (e.g. localhost:5173/?db=test#/strips) opens a
 * separate database, proper-water-<name>, so testing doesn't touch the real one.
 */
export const DEV_DB = import.meta.env.DEV && typeof location !== 'undefined' ? devDbName(location.search) : null

export function devDbName(search: string): string | null {
  const n = new URLSearchParams(search).get('db')
  return n && /^[\w-]{1,32}$/.test(n) ? `proper-water-${n}` : null
}

export const db = new ProperWaterDB(DEV_DB ?? undefined)

/** Ask the browser not to clear this site's storage when space runs low. */
export async function requestPersistence(): Promise<boolean | null> {
  try {
    return navigator.storage?.persist ? await navigator.storage.persist() : null
  } catch {
    return null
  }
}

export interface AddResult {
  added: PhotoRow[]
  /** Files already in the app, and which page they were added on. */
  duplicates: { name: string; kind: PhotoKind }[]
  failed: { name: string; reason: string }[]
}

/** Starting block height for a new bottle photo: in the first bottle photo a block is ~1/54 of the frame height. */
const BLOCK_FRACTION_OF_HEIGHT = 1 / 54
/** The ICC profile and JPEG EXIF sit near the start of the file. */
const HEADER_BYTES = 1 << 19

/**
 * Add photo files: skip ones already added (same SHA-256), decode each once to check it opens
 * and make a thumbnail, read the color space and capture time, and give strip photos a labels
 * row whose test day is the day they were taken. While a strip photo is decoded anyway, its pads
 * are found and measured too.
 */
export async function addPhotos(
  files: File[],
  kind: PhotoKind,
  onProgress?: (done: number, total: number) => void,
): Promise<AddResult> {
  const res: AddResult = { added: [], duplicates: [], failed: [] }
  for (const [i, file] of files.entries()) {
    try {
      if (!isImageFile(file)) {
        res.failed.push({ name: file.name, reason: 'not an image' })
        continue
      }
      const buf = await file.arrayBuffer()
      const id = await sha256Hex(buf)
      const existing = await db.photos.get(id)
      if (existing) {
        res.duplicates.push({ name: file.name, kind: existing.kind })
        continue
      }
      const heic = isHeic(file)
      const blob = new Blob([buf], { type: file.type || (heic ? 'image/heic' : 'image/jpeg') })
      const head = new Uint8Array(buf, 0, Math.min(buf.byteLength, HEADER_BYTES))
      const sourceSpace = detectSourceSpace(head)
      let image
      try {
        image = await loadImage(blob, { heic, space: sourceSpace })
      } catch (e) {
        throw new Error(heic ? `couldn't decode this HEIC photo (${e instanceof Error ? e.message : String(e)})` : "this browser couldn't open it")
      }
      try {
        // JPEG metadata always comes before the image data; HEIC can keep it further in.
        const exif = readExifTime(head) ?? (heic ? readExifTime(new Uint8Array(buf)) : null)
        const taken = takenAtFor(exif, file.lastModified)
        const row: PhotoRow = {
          id,
          kind,
          name: file.name,
          type: blob.type,
          size: file.size,
          lastModified: file.lastModified,
          addedAt: new Date().toISOString(),
          width: image.width,
          height: image.height,
          sourceSpace,
          blob,
          thumb: await makeThumbnail(image),
          edges: null,
          blockSize: kind === 'bottle' ? Math.max(8, Math.round(image.height * BLOCK_FRACTION_OF_HEIGHT)) : null,
          taken,
        }
        const pads = kind === 'strip' ? padRecordFor(id, image, sourceSpace) : null
        await db.transaction('rw', db.photos, db.labels, db.pads, async () => {
          await db.photos.put(row)
          if (kind === 'strip') await db.labels.put(emptyLabels(id, dayOf(taken.local)))
          if (pads) await db.pads.put(pads)
        })
        res.added.push(row)
      } finally {
        releaseImage(image)
      }
    } catch (e) {
      res.failed.push({ name: file.name, reason: e instanceof Error ? e.message : String(e) })
    } finally {
      onProgress?.(i + 1, files.length)
    }
  }
  return res
}

/** Detect and measure a strip photo's pads; null if that fails (the photo can still be added). */
function padRecordFor(id: string, image: Parameters<typeof analyzeStrip>[0], space: PhotoRow['sourceSpace']): PadRecord | null {
  try {
    const a = analyzeStrip(image, space)
    return { id, ladder: a.ladder, nudges: [], whitePoints: [], detection: a.detection, edited: false, readings: a.readings, updatedAt: new Date().toISOString() }
  } catch {
    return null
  }
}

/**
 * Find and measure the pads of strip photos that have no pad record yet (added before pad
 * detection existed, or where it failed). Decodes each photo, so this takes a second or so each.
 */
export async function findMissingPads(onProgress?: (done: number, total: number) => void): Promise<{ found: number; failed: string[] }> {
  const photos = await db.photos.where('kind').equals('strip').toArray()
  const have = new Set((await db.pads.toArray()).map((p) => p.id))
  const todo = photos.filter((p) => !have.has(p.id))
  const failed: string[] = []
  let found = 0
  for (const [i, photo] of todo.entries()) {
    try {
      const image = await loadImage(photo.blob, { heic: isHeic(photo), space: photo.sourceSpace })
      try {
        const rec = padRecordFor(photo.id, image, photo.sourceSpace)
        if (rec) {
          await db.pads.put(rec)
          found++
        } else failed.push(photo.name)
      } finally {
        releaseImage(image)
      }
    } catch {
      failed.push(photo.name)
    }
    onProgress?.(i + 1, todo.length)
  }
  return { found, failed }
}

export async function savePads(rec: PadRecord): Promise<void> {
  await db.pads.put(rec)
}

export async function updatePhoto(id: string, patch: Partial<Omit<PhotoRow, 'id'>>): Promise<void> {
  await db.photos.update(id, patch)
}

/** Remove photos with their labels and pads. */
export async function removePhotos(ids: readonly string[]): Promise<void> {
  await db.transaction('rw', db.photos, db.labels, db.pads, async () => {
    await db.photos.bulkDelete([...ids])
    await db.labels.bulkDelete([...ids])
    await db.pads.bulkDelete([...ids])
  })
}

export async function removePhoto(id: string): Promise<void> {
  await removePhotos([id])
}

// ---- Calibration ----

export async function readCalibration(): Promise<Calibration> {
  const rec = await db.calibrations.get(CURRENT_CALIBRATION)
  return rec ? reconcile(rec.cal).cal : emptyCalibration()
}

/** Read, change and write the calibration in one transaction, so quick clicks can't overwrite each other. */
export async function updateCalibration(fn: (cal: Calibration) => Calibration): Promise<Calibration> {
  return db.transaction('rw', db.calibrations, async () => {
    const cal = fn(await readCalibration())
    await db.calibrations.put({ id: CURRENT_CALIBRATION, cal })
    return cal
  })
}

export async function replaceCalibration(cal: Calibration): Promise<void> {
  await db.calibrations.put({ id: CURRENT_CALIBRATION, cal })
}

export async function clearCalibration(): Promise<void> {
  await db.calibrations.delete(CURRENT_CALIBRATION)
}

// ---- Strip labels ----

/** Labels for these photos, with blank labels for any that have none yet. */
async function labelsFor(ids: readonly string[]): Promise<StripLabels[]> {
  const rows = await db.labels.bulkGet([...ids])
  return ids.map((id, i) => rows[i] ?? emptyLabels(id))
}

/** Apply the same change to several photos' labels. */
export async function labelPhotos(ids: readonly string[], patch: LabelPatch): Promise<void> {
  await db.transaction('rw', db.labels, async () => {
    const rows = await labelsFor(ids)
    await db.labels.bulkPut(rows.map((l) => ({ ...l, ...patch, id: l.id })))
  })
}

/** Set strip numbers, photo id → number. */
export async function setStripNumbers(numbers: ReadonlyMap<string, number>): Promise<void> {
  await db.transaction('rw', db.labels, async () => {
    const ids = [...numbers.keys()]
    const rows = await labelsFor(ids)
    await db.labels.bulkPut(rows.map((l) => ({ ...l, strip: numbers.get(l.id) ?? l.strip })))
  })
}

/** Set each photo's test day back to the day it was taken. */
export async function resetTestDays(ids: readonly string[]): Promise<void> {
  await db.transaction('rw', db.photos, db.labels, async () => {
    const photos = await db.photos.bulkGet([...ids])
    const rows = await labelsFor(ids)
    await db.labels.bulkPut(rows.map((l, i) => ({ ...l, testDay: photos[i]?.taken ? dayOf(photos[i]!.taken!.local) : l.testDay })))
  })
}

// ---- Fountains ----

function isFountainList(v: unknown): v is Fountain[] {
  return Array.isArray(v) && v.every((f) => f && typeof f.code === 'string' && typeof f.building === 'string')
}

export async function readFountains(): Promise<Fountain[]> {
  const row = await db.settings.get(FOUNTAINS_KEY)
  return isFountainList(row?.value) ? row.value.map((f) => ({ code: f.code, building: f.building, note: f.note ?? '' })) : [...DEFAULT_FOUNTAINS]
}

export async function saveFountains(list: readonly Fountain[]): Promise<void> {
  await db.settings.put({ key: FOUNTAINS_KEY, value: list.map((f) => ({ ...f })) })
}

/** Change a fountain's building or note. */
export async function updateFountain(code: string, patch: Partial<Omit<Fountain, 'code'>>): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const list = await readFountains()
    await saveFountains(list.map((f) => (f.code === code ? { ...f, ...patch } : f)))
  })
}

export async function addFountain(f: Fountain): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const list = await readFountains()
    const err = fountainCodeError(f.code, list)
    if (err) throw new Error(err)
    await saveFountains([...list, { ...f, code: f.code.trim() }])
  })
}

/** Rename a fountain's code, relabeling its photos to match. */
export async function renameFountain(from: string, to: string): Promise<void> {
  const next = to.trim()
  if (next === from) return
  await db.transaction('rw', db.settings, db.labels, async () => {
    const list = await readFountains()
    const err = fountainCodeError(next, list, from)
    if (err) throw new Error(err)
    await saveFountains(list.map((f) => (f.code === from ? { ...f, code: next } : f)))
    await db.labels.filter((l) => l.fountain === from).modify({ fountain: next })
  })
}

/** Delete a fountain; its photos lose their fountain label. Returns how many photos that was. */
export async function deleteFountain(code: string): Promise<number> {
  return db.transaction('rw', db.settings, db.labels, async () => {
    const list = await readFountains()
    await saveFountains(list.filter((f) => f.code !== code))
    return db.labels.filter((l) => l.fountain === code).modify({ fountain: null })
  })
}
