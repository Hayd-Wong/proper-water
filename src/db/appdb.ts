/** The app's one database and the operations the pages use. */

import { emptyCalibration, reconcile } from '../calibration/calibration'
import type { Calibration } from '../calibration/types'
import { detectSourceSpace, isHeic, isImageFile, loadImage, makeThumbnail, releaseImage, sha256Hex } from '../image/decode'
import { CURRENT_CALIBRATION, ProperWaterDB, type PhotoKind, type PhotoRow } from './db'

export const db = new ProperWaterDB()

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
  duplicates: string[]
  failed: { name: string; reason: string }[]
}

/** Starting block height for a new bottle photo: in the first bottle photo a block is ~1/54 of the frame height. */
const BLOCK_FRACTION_OF_HEIGHT = 1 / 54
/** The ICC profile sits near the start of the file. */
const PROFILE_SEARCH_BYTES = 1 << 18

export async function addPhotos(files: File[], kind: PhotoKind): Promise<AddResult> {
  const res: AddResult = { added: [], duplicates: [], failed: [] }
  for (const file of files) {
    if (!isImageFile(file)) {
      res.failed.push({ name: file.name, reason: 'not an image' })
      continue
    }
    try {
      const buf = await file.arrayBuffer()
      const id = await sha256Hex(buf)
      if (await db.photos.get(id)) {
        res.duplicates.push(file.name)
        continue
      }
      const blob = new Blob([buf], { type: file.type || 'image/jpeg' })
      let image
      try {
        image = await loadImage(blob)
      } catch {
        throw new Error(isHeic(file) ? "this browser can't open HEIC photos; Safari can, or export them as JPEG" : "this browser couldn't open it")
      }
      try {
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
          sourceSpace: detectSourceSpace(new Uint8Array(buf, 0, Math.min(buf.byteLength, PROFILE_SEARCH_BYTES))),
          blob,
          thumb: await makeThumbnail(image),
          edges: null,
          blockSize: kind === 'bottle' ? Math.max(8, Math.round(image.height * BLOCK_FRACTION_OF_HEIGHT)) : null,
        }
        await db.photos.put(row)
        res.added.push(row)
      } finally {
        releaseImage(image)
      }
    } catch (e) {
      res.failed.push({ name: file.name, reason: e instanceof Error ? e.message : String(e) })
    }
  }
  return res
}

export async function updatePhoto(id: string, patch: Partial<Omit<PhotoRow, 'id'>>): Promise<void> {
  await db.photos.update(id, patch)
}

export async function removePhoto(id: string): Promise<void> {
  await db.photos.delete(id)
}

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
