/**
 * Everything the app saves lives in IndexedDB in this browser (via Dexie): photos, the chart
 * calibration, strip labels and settings. Nothing is uploaded. The database is named
 * "proper-water" so it stays separate from the launch planner, which shares the
 * hide-in-minion.github.io origin.
 *
 * Labels sit in their own small table keyed by photo id, so labeling a batch never rewrites the
 * photo rows (which hold the original files).
 */

import Dexie, { type EntityTable } from 'dexie'
import type { BottleEdges } from '../calibration/geometry'
import type { Calibration } from '../calibration/types'
import type { WorkingSpace } from '../color/spaces'
import type { StripLabels } from '../strips/labels'
import type { TakenAt } from '../strips/time'

export type PhotoKind = 'bottle' | 'strip'

export interface PhotoRow {
  /** SHA-256 of the file, so the same photo can't be added twice. */
  id: string
  kind: PhotoKind
  name: string
  type: string
  size: number
  lastModified: number
  addedAt: string
  width: number
  height: number
  /** The space the pixel values are stored in, from the embedded ICC profile. */
  sourceSpace: WorkingSpace
  /** The original file, byte for byte. */
  blob: Blob
  thumb: Blob
  /** Bottle photos: the bottle's silhouette edges, photo pixels. */
  edges: BottleEdges | null
  /** Bottle photos: height of one printed block, photo pixels. */
  blockSize: number | null
  /** When the photo was taken: from its EXIF data, else the file's date. (Absent on photos added before labels existed.) */
  taken?: TakenAt | null
}

export interface CalibrationRecord {
  id: string
  cal: Calibration
}

export interface SettingRow {
  key: string
  value: unknown
}

export const CURRENT_CALIBRATION = 'current'
/** Settings key for the fountain list (an array of Fountain). */
export const FOUNTAINS_KEY = 'fountains'

export class ProperWaterDB extends Dexie {
  photos!: EntityTable<PhotoRow, 'id'>
  calibrations!: EntityTable<CalibrationRecord, 'id'>
  settings!: EntityTable<SettingRow, 'key'>
  labels!: EntityTable<StripLabels, 'id'>

  constructor(name = 'proper-water') {
    super(name)
    this.version(1).stores({
      photos: 'id, kind, addedAt',
      calibrations: 'id',
      settings: 'key',
    })
    // Step 2: strip labels.
    this.version(2).stores({
      photos: 'id, kind, addedAt',
      calibrations: 'id',
      settings: 'key',
      labels: 'id',
    })
  }
}
