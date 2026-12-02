/** Running pad detection and measurement on a decoded photo, in the browser. */

import type { WorkingSpace } from '../color/spaces'
import { readRegion, readSpaceFor, type LoadedImage } from '../image/decode'
import { PAD_COUNT, PITCH_PER_WIDTH, detectStrip, type Detection, type PadLadder, type Pt, type RGBAImage } from './detect'
import { measurePads, padFrame, type PadReading, type WhitePoint } from './pads'

/** Longest side of the reduced copy the detector looks at (~1,600 px is plenty for finding lines). */
const DETECT_SIDE = 1600

/** A reduced copy of the photo for the detector, and the photo's size over the copy's. */
export function smallCopy(image: LoadedImage): { img: RGBAImage; scale: number } {
  const k = Math.min(1, DETECT_SIDE / Math.max(image.width, image.height))
  const w = Math.max(1, Math.round(image.width * k))
  const h = Math.max(1, Math.round(image.height * k))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('This browser has no canvas.')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image.source, 0, 0, w, h)
  const d = ctx.getImageData(0, 0, w, h)
  return { img: { data: d.data, width: w, height: h }, scale: image.width / w }
}

/** Where to start when no strip was found: a ladder down the middle of the photo, to drag into place. */
export function defaultLadder(image: { width: number; height: number }): PadLadder {
  const size = Math.max(8, Math.round(image.width * 0.018))
  const span = (PAD_COUNT - 1) * PITCH_PER_WIDTH * size
  const x = image.width / 2
  const y = image.height / 2 - span / 2
  return { first: { x, y }, last: { x, y: y + span }, size }
}

/** Everything that decides where the pads and the white are. */
export interface Placement {
  ladder: PadLadder
  nudges: (Pt | null)[]
  whitePoints: WhitePoint[]
  paper: Detection['paper']
}

export function measurePlacement(image: LoadedImage, sourceSpace: WorkingSpace, p: Placement): PadReading[] {
  const space = readSpaceFor(sourceSpace)
  return measurePads(
    (r) => readRegion(image, r, space),
    padFrame(p.ladder, p.nudges),
    { points: p.whitePoints, paper: p.paper },
    { spaceFallback: space !== sourceSpace },
  )
}

/** Find the strip and its pads, and measure them. */
export function analyzeStrip(
  image: LoadedImage,
  sourceSpace: WorkingSpace,
  whitePoints: WhitePoint[] = [],
): { detection: Detection | null; ladder: PadLadder; readings: PadReading[] } {
  const { img, scale } = smallCopy(image)
  const space = readSpaceFor(sourceSpace)
  const detection = detectStrip(img, scale, image.width, image.height, (r) => readRegion(image, r, space))
  const ladder = detection?.ladder ?? defaultLadder(image)
  const readings = measurePlacement(image, sourceSpace, { ladder, nudges: [], whitePoints, paper: detection?.paper ?? null })
  return { detection, ladder, readings }
}
