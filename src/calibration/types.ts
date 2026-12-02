/** What a calibration stores: one measured color per chart block, saved as JSON. */

import type { Vec3, WorkingSpace } from '../color/spaces'

/** Which white bands a block's white came from. */
export type WhiteFrom = 'both' | 'above' | 'below'

/**
 * Why a block sample may be unreliable.
 *   edge           more than 30° around the curve of the bottle
 *   no-edges       bottle edges not set, so the curve can't be checked
 *   uneven         the sampled pixels vary a lot (printed text, an outline, glare)
 *   clipped        many pixels have a channel at 0 or 255, so true color is lost
 *   white-few      too little white label found around the block
 *   white-uneven   the white around the block varies from place to place (shadow, printing)
 *   white-dark     the "white" came out darker than the block itself
 *   gamut-fallback a Display P3 photo had to be read as sRGB (browser can't read P3)
 */
export type BlockWarning =
  | 'edge'
  | 'no-edges'
  | 'uneven'
  | 'clipped'
  | 'white-few'
  | 'white-uneven'
  | 'white-dark'
  | 'gamut-fallback'

export const BLOCK_WARNINGS: readonly BlockWarning[] = [
  'edge',
  'no-edges',
  'uneven',
  'clipped',
  'white-few',
  'white-uneven',
  'white-dark',
  'gamut-fallback',
]

export interface BlockSample {
  /** Chart value this block stands for. */
  value: number
  /** White-corrected CIELAB (D65): the label's white around the block is L* 100. */
  lab: Vec3
  /** CIELAB as photographed, before white correction. */
  labRaw: Vec3
  /** Mean linear RGB of the kept pixels, in `space`, as photographed. */
  linear: Vec3
  /** Linear RGB of the label white around the block, in `space`. */
  white: Vec3
  /** Color space the pixel values were read in. */
  space: WorkingSpace
  /** Pixels in the sample rectangle, and how many survived outlier trimming. */
  pixels: number
  kept: number
  /** RMS ΔE76 of the kept pixels about their mean: how even the block is. */
  spread: number
  /** Fraction of sample pixels with a channel at 0–4 or 251–255. */
  clipped: number
  whitePixels: number
  /** How uneven the white is: RMS ΔE76 of small areas of it about the overall white. */
  whiteSpread: number
  /** Which white bands were used: both, or only one when the other had something printed in it. */
  whiteFrom?: WhiteFrom
  /** Degrees around the bottle from the line of sight; null when the edges weren't set. */
  theta: number | null
  warnings: BlockWarning[]
  /** SHA-256 of the bottle photo, and its file name. */
  photoId: string
  photoName: string
  /** Block center and block height in the photo's pixels. */
  x: number
  y: number
  blockSize: number
  sampledAt: string
}

/** The kit's acceptable range for a row: the chart's black box, from min to max value. */
export interface KitRange {
  min: number
  max: number
}

export interface CalRow {
  key: string
  name: string
  unit: string
  values: number[]
  kitRange: KitRange | null
  /** One entry per value; null until sampled. */
  blocks: (BlockSample | null)[]
}

export interface Calibration {
  format: 'proper-water-calibration'
  version: 1
  kit: string
  createdAt: string
  updatedAt: string
  rows: CalRow[]
}
