/** Synthetic photo regions with a known answer, for testing the block sampler. */
import { encode, type Vec3, type WorkingSpace } from '../src/color/spaces'
import type { BlockGeometry, PixelRegion } from '../src/calibration/sample'
import type { BlockSample } from '../src/calibration/types'

export interface SceneOptions {
  /** Block height B in pixels. */
  B: number
  /** True reflectance of the block relative to the label white (linear RGB, 0–1). */
  block: Vec3
  /** Light × camera gain per channel: what the white label records in linear RGB. */
  light: Vec3
  /** Reflectance of the neighbouring blocks left and right. */
  neighbour?: Vec3
  /** Fraction of the sample rectangle covered by dark "text" pixels. */
  textInBlock?: number
  /** Fraction of the white bands covered by dark "text" pixels. */
  textInBands?: number
  cosTheta?: number
  space?: WorkingSpace
  /** Reflectance of everything below the block row (e.g. the label's blue band under the last row). */
  below?: Vec3
  /** A tint over the right-hand share `cover` of the white band below the block. */
  tintBelow?: { refl: Vec3; cover: number }
  /** Pseudo-random per-pixel noise, ± this many 8-bit levels, as in a full-resolution photo. */
  noise?: number
}

const to8 = (c: number) => Math.max(0, Math.min(255, Math.round(encode(c) * 255)))

/**
 * A 3B × 3B region centred on one block, as a camera would record it: every pixel's linear value
 * is light ⊙ reflectance, then gamma-encoded to 8 bits. "Text" is a deterministic scatter of dark
 * pixels so the tests are repeatable.
 */
export function scene(o: SceneOptions): { region: PixelRegion; g: BlockGeometry } {
  const size = Math.round(3 * o.B)
  const x0 = 100
  const y0 = 200
  const cosTheta = o.cosTheta ?? 1
  const g: BlockGeometry = { cx: x0 + size / 2, cy: y0 + size / 2, size: o.B, cosTheta }
  const data = new Uint8ClampedArray(size * size * 4)
  const neighbour = o.neighbour ?? [0.15, 0.45, 0.3]
  let textCount = 0
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const dx = (x0 + px + 0.5 - g.cx) / (o.B * cosTheta)
      const dy = (y0 + py + 0.5 - g.cy) / o.B
      let refl: Vec3 = [1, 1, 1]
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) refl = o.block
      else if (Math.abs(dx) >= 0.65 && Math.abs(dy) < 0.5) refl = neighbour
      const inSample = Math.abs(dx) < 0.25 && Math.abs(dy) < 0.25
      const inBands = Math.abs(dx) < 0.5 && Math.abs(dy) >= 0.6 && Math.abs(dy) < 0.95
      if (o.below && dy >= 0.5) refl = o.below
      if (o.tintBelow && Math.abs(dx) < 0.5 && dy >= 0.6 && dx + 0.5 > 1 - o.tintBelow.cover) refl = o.tintBelow.refl
      const textFrac = inSample ? (o.textInBlock ?? 0) : inBands ? (o.textInBands ?? 0) : 0
      // Low-discrepancy scatter: pixel k is "text" when frac(k·φ) < textFrac.
      if (textFrac > 0 && ((textCount++ * 0.6180339887) % 1) < textFrac) refl = [0.03, 0.03, 0.03]
      const i = (py * size + px) * 4
      for (let c = 0; c < 3; c++) {
        // Deterministic noise: a hash of the pixel and channel, mapped to ± noise levels.
        const h = Math.sin((py * 7919 + px * 104729 + c * 31337) * 12.9898) * 43758.5453
        const jitter = o.noise ? Math.round((h - Math.floor(h) - 0.5) * 2 * o.noise) : 0
        data[i + c] = Math.max(0, Math.min(255, to8(refl[c] * o.light[c]) + jitter))
      }
      data[i + 3] = 255
    }
  }
  return { region: { data, width: size, height: size, x0, y0, space: o.space ?? 'srgb' }, g }
}

/** A plausible saved block sample with a chosen corrected color. */
export function fakeSample(value: number, lab: [number, number, number]): BlockSample {
  return {
    value,
    lab,
    labRaw: [lab[0] * 0.7, lab[1], lab[2]],
    linear: [0.2, 0.2, 0.2],
    white: [0.4, 0.41, 0.45],
    space: 'srgb',
    pixels: 400,
    kept: 300,
    spread: 1.1,
    clipped: 0,
    whitePixels: 300,
    whiteSpread: 1.2,
    whiteFrom: 'both',
    theta: 12,
    warnings: [],
    photoId: 'abc',
    photoName: 'IMG_0001.jpg',
    x: 100,
    y: 200,
    blockSize: 37,
    sampledAt: '2026-12-02T15:00:00Z',
  }
}
