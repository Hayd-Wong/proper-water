/**
 * A synthetic strip photo with a known answer, laid out like the first test session's photos (a
 * strip on a black holder under a rubber band), or with `onPaper` like the second session's (a
 * strip lying on lined paper).
 */

import type { PixelRegion } from '../../src/calibration/sample'
import { encode, type Vec3 } from '../../src/color/spaces'
import type { RGBAImage } from '../../src/strips/detect'

export interface StripSceneOptions {
  width?: number
  height?: number
  /** Strip width w, px. */
  w?: number
  /** Pad spacing, in strip widths. */
  pitch?: number
  /** x = x0 + slope · y for the strip's center line. */
  x0?: number
  slope?: number
  /** Pad 1's center, y. */
  y1?: number
  /** Pad colors as reflectance (linear, 0–1), 16 of them. */
  pads?: Vec3[]
  /** Reflectance of the strip's plastic. */
  plastic?: Vec3
  /** Light: what a white of reflectance 1 records (linear), at the top and the bottom of the photo. */
  lightTop?: Vec3
  lightBottom?: Vec3
  /** A white paper strip this far to the right of the strip's center (px), this wide; none if 0. */
  paperOffset?: number
  paperWidth?: number
  /** Leave the shadow line out under these pads (0-based). */
  noShadow?: number[]
  /** A bright, plain streak across the holder (a glossy reflection): x = x0 + slope · y, this wide. */
  streak?: { x0: number; slope: number; width: number }
  /**
   * The second session's setup: no holder or band, the strip lying on white paper ruled with thin
   * blue lines every `lineEvery` px, its glossy plastic brighter than the paper, a shadow along its
   * right edge and none under the pads. Below `paperBottom` (y) is a darker cardboard floor.
   */
  onPaper?: boolean
  paperBottom?: number
  lineEvery?: number
}

export interface StripScene {
  image: RGBAImage
  /** True pad centers. */
  centers: { x: number; y: number }[]
  w: number
  pitch: number
  bandTop: number
  region(r: { x0: number; y0: number; x1: number; y1: number }): PixelRegion
}

/** Sixteen plausible pad colors (linear reflectance), roughly a fresh strip in clean water. */
export const DEFAULT_PADS: Vec3[] = [
  [0.55, 0.62, 0.7],
  [0.9, 0.9, 0.88],
  [0.85, 0.82, 0.8],
  [0.9, 0.9, 0.9],
  [0.7, 0.85, 0.25],
  [0.85, 0.6, 0.3],
  [0.9, 0.65, 0.05],
  [0.85, 0.25, 0.05],
  [0.9, 0.88, 0.85],
  [0.7, 0.8, 0.75],
  [0.45, 0.05, 0.12],
  [0.88, 0.7, 0.45],
  [0.88, 0.88, 0.86],
  [0.55, 0.75, 0.45],
  [0.35, 0.6, 0.2],
  [0.85, 0.45, 0.05],
]

const to8 = (c: number) => Math.max(0, Math.min(255, Math.round(encode(Math.max(0, Math.min(1, c))) * 255)))

export function stripScene(o: StripSceneOptions = {}): StripScene {
  const W = o.width ?? 700
  const H = o.height ?? 1800
  const w = o.w ?? 30
  const pitch = (o.pitch ?? 1.44) * w
  const x0 = o.x0 ?? 340
  const slope = o.slope ?? 0.04
  const y1 = o.y1 ?? 420
  const pads = o.pads ?? DEFAULT_PADS
  const onPaper = o.onPaper ?? false
  const plastic = o.plastic ?? (onPaper ? [1, 1, 1] : [0.92, 0.92, 0.92])
  const lightTop = o.lightTop ?? [0.95, 0.95, 0.95]
  const lightBottom = o.lightBottom ?? [0.85, 0.85, 0.85]
  const centers = pads.map((_, k) => ({ y: y1 + k * pitch, x: x0 + slope * (y1 + k * pitch) }))
  const tipY = onPaper ? y1 - 0.8 * w : y1 - w / 2
  const bandTop = centers[15].y + 0.6 * w
  const bandBottom = bandTop + 0.7 * w
  const endY = onPaper ? centers[15].y + 3 * w : bandBottom + 1.5 * w
  const holder = onPaper
    ? { x0: 0, x1: 0, y0: 0, y1: 0 }
    : { x0: x0 + slope * 900 - 4.5 * w, x1: x0 + slope * 900 + 4.5 * w, y0: tipY - 2 * w, y1: endY + 2 * w }
  const paperBottom = o.paperBottom ?? H
  const lineEvery = o.lineEvery ?? Math.round(1.8 * w)
  const data = new Uint8ClampedArray(W * H * 4)
  const shadowless = new Set(o.noShadow ?? [])
  for (let y = 0; y < H; y++) {
    const f = y / (H - 1)
    const light = [0, 1, 2].map((c) => lightTop[c] + f * (lightBottom[c] - lightTop[c]))
    const ax = x0 + slope * (y + 0.5)
    for (let x = 0; x < W; x++) {
      const px = x + 0.5
      const py = y + 0.5
      let refl: Vec3 = [0.55, 0.4, 0.25] // cardboard
      if (onPaper && py < paperBottom) refl = px % lineEvery < 2 ? [0.45, 0.55, 0.85] : [0.8, 0.8, 0.8] // ruled paper
      if (onPaper && py >= tipY && py < endY && px - ax >= w / 2 && px - ax < w / 2 + 2) refl = refl.map((c) => 0.35 * c) as Vec3 // edge shadow
      const inHolder = px >= holder.x0 && px < holder.x1 && py >= holder.y0 && py < holder.y1
      if (inHolder) {
        // Black, with a glossy reflection over its top part (as bright as the strip, as in the real photos).
        refl = py < y1 + 2 * pitch ? [0.75, 0.75, 0.75] : [0.02, 0.02, 0.02]
      }
      const across = Math.abs(px - ax)
      if (inHolder && py >= bandTop && py < bandBottom) refl = [0.8, 0.15, 0.08] // rubber band
      else if (across < w / 2 && py >= tipY && py < endY) {
        refl = plastic
        const k = Math.round((py - y1) / pitch)
        if (k >= 0 && k < 16) {
          const dy = py - centers[k].y
          if (Math.abs(dy) < w / 2) refl = pads[k]
          else if (!onPaper && dy >= w / 2 && dy < w / 2 + 3 && !shadowless.has(k)) refl = [0.25, 0.25, 0.25] // shadow line
        }
      } else if (o.paperOffset && Math.abs(px - (ax + o.paperOffset)) < (o.paperWidth ?? 40) / 2 && py >= tipY - w && py < endY) {
        refl = [0.97, 0.97, 0.97]
      } else if (inHolder && o.streak && Math.abs(px - (o.streak.x0 + o.streak.slope * py)) < o.streak.width / 2) {
        refl = [0.6, 0.6, 0.62]
      }
      const i = 4 * (y * W + x)
      data[i] = to8(refl[0] * light[0])
      data[i + 1] = to8(refl[1] * light[1])
      data[i + 2] = to8(refl[2] * light[2])
      data[i + 3] = 255
    }
  }
  const image = { data, width: W, height: H }
  return {
    image,
    centers,
    w,
    pitch,
    bandTop,
    region(r) {
      const rx0 = Math.max(0, Math.floor(r.x0))
      const ry0 = Math.max(0, Math.floor(r.y0))
      const rx1 = Math.min(W, Math.ceil(r.x1))
      const ry1 = Math.min(H, Math.ceil(r.y1))
      const rw = rx1 - rx0
      const out = new Uint8ClampedArray(rw * (ry1 - ry0) * 4)
      for (let y = ry0; y < ry1; y++) out.set(data.subarray(4 * (y * W + rx0), 4 * (y * W + rx1)), 4 * (y - ry0) * rw)
      return { data: out, width: rw, height: ry1 - ry0, x0: rx0, y0: ry0, space: 'srgb' }
    },
  }
}

/** A box-filtered copy, k times smaller. */
export function shrink(img: RGBAImage, k: number): RGBAImage {
  const w = Math.floor(img.width / k)
  const h = Math.floor(img.height / k)
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const s = [0, 0, 0]
      for (let j = 0; j < k; j++)
        for (let i = 0; i < k; i++) for (let c = 0; c < 3; c++) s[c] += img.data[4 * ((y * k + j) * img.width + x * k + i) + c]
      const o = 4 * (y * w + x)
      for (let c = 0; c < 3; c++) out[o + c] = s[c] / (k * k)
      out[o + 3] = 255
    }
  return { data: out, width: w, height: h }
}
