/**
 * Everything the app saves lives in IndexedDB in this browser (via Dexie): photos, the chart
 * calibration, strip labels and settings. Nothing is uploaded. The database is named
 * "proper-water" so it stays separate from the launch planner, which shares the
 * hide-in-minion.github.io origin.
 *
 * Labels and pad placements sit in their own small tables keyed by photo id, so editing them
 * never rewrites the photo rows (which hold the original files).
 */

import Dexie, { type EntityTable } from 'dexie'
import type { BottleEdges } from '../calibration/geometry'
import type { Calibration } from '../calibration/types'
import type { WorkingSpace } from '../color/spaces'
import type { Detection, PadLadder, Pt } from '../strips/detect'
import type { StripLabels } from '../strips/labels'
import type { PadReading, WhitePoint } from '../strips/pads'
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
  /**
   * The original file, byte for byte. Missing for strips that came from a project file (which
   * carries thumbnails, not photos) until the same file is added here.
   */
  blob?: Blob
  thumb: Blob
  /** Bottle photos: the bottle's silhouette edges, photo pixels. */
  edges: BottleEdges | null
  /** Bottle photos: height of one printed block, photo pixels. */
  blockSize: number | null
  /** When the photo was taken: from its EXIF data, else the file's date. (Absent on photos added before labels existed.) */
  taken?: TakenAt | null
}

/** Where a strip photo's pads are and what they read. Keyed by the photo's id. */
export interface PadRecord {
  id: string
  /** The pads as placed now: as detected, or moved by hand. */
  ladder: PadLadder
  /** Per-pad nudges on top of the ladder (photo pixels), or null. */
  nudges: (Pt | null)[]
  /** White points clicked on the photo. */
  whitePoints: WhitePoint[]
  /** What the detector found, for "Reset to detected"; null when it found no strip. */
  detection: Detection | null
  /** Moved, nudged, flipped or given white points by hand. */
  edited: boolean
  /** Readings for the current placement, pad 1 to 16. */
  readings: PadReading[]
  updatedAt: string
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
  pads!: EntityTable<PadRecord, 'id'>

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
    // Step 3: where each strip photo's pads are, and their readings.
    this.version(3).stores({
      photos: 'id, kind, addedAt',
      calibrations: 'id',
      settings: 'key',
      labels: 'id',
      pads: 'id',
    })
  }
}
