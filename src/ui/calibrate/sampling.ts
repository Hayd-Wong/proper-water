/** Sampling one block from a bottle photo at a clicked point (browser side). */

import { nowIso } from '../../calibration/calibration'
import { bottleTheta } from '../../calibration/geometry'
import { blockWarnings, measureBlock, readBounds, whiteIsLabel, type BlockGeometry } from '../../calibration/sample'
import type { BlockSample } from '../../calibration/types'
import type { PhotoRow } from '../../db/db'
import { readRegion, readSpaceFor, type LoadedImage } from '../../image/decode'

const DEG = Math.PI / 180

/** θ at column x, or null when the photo has no usable edges. */
export function thetaAt(photo: Pick<PhotoRow, 'edges'>, x: number): number | null {
  if (!photo.edges) return null
  const t = bottleTheta(x, photo.edges)
  return Number.isFinite(t) ? t : null
}

export function geometryAt(photo: Pick<PhotoRow, 'edges' | 'blockSize'>, x: number, y: number): BlockGeometry {
  const theta = thetaAt(photo, x)
  return { cx: x, cy: y, size: photo.blockSize ?? 30, cosTheta: theta === null ? 1 : Math.cos(theta * DEG) }
}

export function sampleBlockAt(image: LoadedImage, photo: PhotoRow, value: number, x: number, y: number): BlockSample {
  const e = photo.edges
  if (e && (x <= e.left || x >= e.right)) {
    throw new Error("That spot is outside the bottle's edges (the green lines). Click a block on the chart, or drag a green line if it's off.")
  }
  const theta = thetaAt(photo, x)
  const g = geometryAt(photo, x, y)
  const space = readSpaceFor(photo.sourceSpace)
  const region = readRegion(image, readBounds(g), space)
  const m = measureBlock(region, g)
  if (!whiteIsLabel(m)) {
    throw new Error(
      "There's no white label right above and below that spot (what's there is missing or too colored), so it can't be a chart block. Click the middle of a block, and check that the block size matches the printed blocks.",
    )
  }
  return {
    value,
    lab: m.lab,
    labRaw: m.patch.labRaw,
    linear: m.patch.linear,
    white: m.white.linear,
    space,
    pixels: m.patch.pixels,
    kept: m.patch.kept,
    spread: m.patch.spread,
    clipped: m.patch.clipped,
    whitePixels: m.white.used,
    whiteSpread: m.white.spread,
    whiteFrom: m.white.from,
    theta,
    warnings: blockWarnings(m, theta, { spaceFallback: space !== photo.sourceSpace }),
    photoId: photo.id,
    photoName: photo.name,
    x,
    y,
    blockSize: g.size,
    sampledAt: nowIso(),
  }
}
