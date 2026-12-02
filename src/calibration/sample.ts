/**
 * Measuring one chart block from the photo's pixels.
 *
 * The block is a square of height B (set by the user to match the printed blocks). Around a
 * click at the block's center:
 *
 *   sample rectangle  the middle 50 % of the block's width and height (the flat middle, clear of
 *                     the black range-box lines along the edges). On the curved bottle the
 *                     block looks narrower by cos θ, so the rectangle shrinks with it.
 *   white bands       the white label directly above and below the block, from 0.6 B to 0.95 B
 *                     from the center. They sit at the same θ as the block, so they share its
 *                     curvature shading and the light's top-to-bottom falloff.
 *
 * Sample color. Printed text ("Soft", "Hard", value labels) and stray glare are a minority of the
 * pixels, so: convert each pixel to Lab, find the per-channel median, rank pixels by ΔE76 from
 * the median, keep the closest 75 %, and average the kept pixels in linear light (averaging light,
 * not gamma-encoded numbers, is what a larger, blurrier pixel would have recorded).
 *
 * White. In the bands, dark text and lines are the minority and the label is the bright majority,
 * so take the pixels between the 60th and 97th percentile of luminance (dropping the top 3 % as
 * possible glare) and average them in linear light.
 *
 * Correction. lab = Lab(adaptToWhite(XYZ_sample, XYZ_white)): a Bradford chromatic adaptation in
 * linear light (see color/spaces.ts), so the label white becomes L* 100, a* = b* = 0 whatever the
 * exposure, color cast or shading were, and the result doesn't depend on sRGB vs Display P3.
 */

import { deltaE76 } from '../color/deltaE'
import { LINEAR_8BIT, RGB_TO_XYZ, labRelativeToWhite, linearToLab, luminance, xyzToLab, type Vec3, type WorkingSpace } from '../color/spaces'
import { mulMatVec } from '../lib/mat3'
import { median, quantileSorted, sortedCopy } from '../lib/stats'
import type { BlockWarning } from './types'

/** A rectangle of pixels copied out of a photo. */
export interface PixelRegion {
  /** RGBA, row by row. */
  data: Uint8ClampedArray | Uint8Array
  width: number
  height: number
  /** Photo coordinates of the region's top-left pixel. */
  x0: number
  y0: number
  /** The color space the values are in. */
  space: WorkingSpace
}

/** Half-open rectangle in photo coordinates: x0 ≤ x < x1. */
export interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface BlockGeometry {
  /** Block center, photo pixels. */
  cx: number
  cy: number
  /** Block height B, photo pixels. */
  size: number
  /** cos θ: horizontal foreshortening on the bottle (1 when flat). */
  cosTheta: number
}

export const SAMPLE_FRACTION = 0.5
export const WHITE_BAND = { inner: 0.6, outer: 0.95 } as const
export const KEEP_FRACTION = 0.75
export const WHITE_QUANTILES = { lo: 0.6, hi: 0.97 } as const

/** Warning thresholds. First guesses, to be tuned on real photos. */
export const LIMITS = {
  /** Degrees around the bottle. */
  edgeDeg: 30,
  /** RMS ΔE76 of the kept sample pixels. */
  spread: 4,
  /** Share of sample pixels with a clipped channel. */
  clipped: 0.05,
  /** RMS ΔE76 of the white pixels used. */
  whiteSpread: 4,
  minWhitePixels: 20,
  /** The white's luminance must be at least this fraction of the block's. */
  whiteDarkRatio: 0.9,
  /**
   * Largest saturation C*ab / L* the as-shot white may have. The label measured 0.04–0.06 in the
   * first bottle photo and the cardboard around it 0.28–0.47, so above this it isn't the label.
   */
  whiteSaturation: 0.25,
} as const

export function blockRect(g: BlockGeometry): Rect {
  const hw = (g.size * g.cosTheta) / 2
  const hh = g.size / 2
  return { x0: g.cx - hw, y0: g.cy - hh, x1: g.cx + hw, y1: g.cy + hh }
}

export function sampleRect(g: BlockGeometry): Rect {
  const hw = (SAMPLE_FRACTION * g.size * g.cosTheta) / 2
  const hh = (SAMPLE_FRACTION * g.size) / 2
  return { x0: g.cx - hw, y0: g.cy - hh, x1: g.cx + hw, y1: g.cy + hh }
}

/** The white label directly above and below the block. */
export function whiteBands(g: BlockGeometry): [Rect, Rect] {
  const hw = (g.size * g.cosTheta) / 2
  const i = WHITE_BAND.inner * g.size
  const o = WHITE_BAND.outer * g.size
  return [
    { x0: g.cx - hw, y0: g.cy - o, x1: g.cx + hw, y1: g.cy - i },
    { x0: g.cx - hw, y0: g.cy + i, x1: g.cx + hw, y1: g.cy + o },
  ]
}

/** Whole-pixel bounds to copy out of the photo: the block, its white bands and a small margin. */
export function readBounds(g: BlockGeometry, margin = 2): Rect {
  const hw = (g.size * g.cosTheta) / 2 + margin
  const hh = WHITE_BAND.outer * g.size + margin
  return {
    x0: Math.floor(g.cx - hw),
    y0: Math.floor(g.cy - hh),
    x1: Math.ceil(g.cx + hw),
    y1: Math.ceil(g.cy + hh),
  }
}

/** Offsets into region.data of the pixels whose centers fall inside rect. */
export function pixelOffsets(region: PixelRegion, rect: Rect): number[] {
  // Pixel (px, py) covers photo x in [x0 + px, x0 + px + 1); its center is x0 + px + 0.5.
  const pxA = Math.max(0, Math.ceil(rect.x0 - region.x0 - 0.5))
  const pxB = Math.min(region.width, Math.ceil(rect.x1 - region.x0 - 0.5))
  const pyA = Math.max(0, Math.ceil(rect.y0 - region.y0 - 0.5))
  const pyB = Math.min(region.height, Math.ceil(rect.y1 - region.y0 - 0.5))
  const out: number[] = []
  for (let py = pyA; py < pyB; py++) {
    for (let px = pxA; px < pxB; px++) out.push((py * region.width + px) * 4)
  }
  return out
}

const isClipped = (v: number) => v <= 4 || v >= 251

export interface PatchStats {
  /** Mean linear RGB of the kept pixels. */
  linear: Vec3
  labRaw: Vec3
  pixels: number
  kept: number
  spread: number
  clipped: number
}

/** Trimmed mean of a patch: keep the pixels closest (ΔE76) to the per-channel median Lab. */
export function patchStats(region: PixelRegion, rect: Rect, keep = KEEP_FRACTION): PatchStats {
  const offs = pixelOffsets(region, rect)
  const n = offs.length
  if (n === 0) throw new Error('The sample area has no pixels: it is outside the photo or too narrow to sample.')
  const d = region.data
  const M = RGB_TO_XYZ[region.space]
  const lin = new Float64Array(n * 3)
  const L = new Float64Array(n)
  const A = new Float64Array(n)
  const B = new Float64Array(n)
  let clipped = 0
  for (let k = 0; k < n; k++) {
    const o = offs[k]
    if (isClipped(d[o]) || isClipped(d[o + 1]) || isClipped(d[o + 2])) clipped++
    const rgb: Vec3 = [LINEAR_8BIT[d[o]], LINEAR_8BIT[d[o + 1]], LINEAR_8BIT[d[o + 2]]]
    lin[3 * k] = rgb[0]
    lin[3 * k + 1] = rgb[1]
    lin[3 * k + 2] = rgb[2]
    const lab = xyzToLab(mulMatVec(M, rgb))
    L[k] = lab[0]
    A[k] = lab[1]
    B[k] = lab[2]
  }
  const med: Vec3 = [median(L), median(A), median(B)]
  const dist = new Float64Array(n)
  for (let k = 0; k < n; k++) dist[k] = deltaE76([L[k], A[k], B[k]], med)
  const order = Array.from({ length: n }, (_, i) => i).sort((i, j) => dist[i] - dist[j])
  const m = Math.max(1, Math.round(n * keep))
  let sr = 0
  let sg = 0
  let sb = 0
  for (let j = 0; j < m; j++) {
    const k = order[j]
    sr += lin[3 * k]
    sg += lin[3 * k + 1]
    sb += lin[3 * k + 2]
  }
  const linear: Vec3 = [sr / m, sg / m, sb / m]
  const labRaw = linearToLab(linear, region.space)
  let ss = 0
  for (let j = 0; j < m; j++) {
    const k = order[j]
    ss += deltaE76([L[k], A[k], B[k]], labRaw) ** 2
  }
  return { linear, labRaw, pixels: n, kept: m, spread: Math.sqrt(ss / m), clipped: clipped / n }
}

export interface WhiteStats {
  /** Mean linear RGB of the white pixels used. */
  linear: Vec3
  pixels: number
  used: number
  spread: number
  luminance: number
}

/** The label white in the bands: mean of the pixels between the 60th and 97th luminance percentile. */
export function whiteStats(region: PixelRegion, rects: Rect[]): WhiteStats {
  const offs = rects.flatMap((r) => pixelOffsets(region, r))
  const n = offs.length
  const none: WhiteStats = { linear: [NaN, NaN, NaN], pixels: n, used: 0, spread: NaN, luminance: NaN }
  if (n === 0) return none
  const d = region.data
  const lin = new Float64Array(n * 3)
  const Y = new Float64Array(n)
  for (let k = 0; k < n; k++) {
    const o = offs[k]
    const rgb: Vec3 = [LINEAR_8BIT[d[o]], LINEAR_8BIT[d[o + 1]], LINEAR_8BIT[d[o + 2]]]
    lin[3 * k] = rgb[0]
    lin[3 * k + 1] = rgb[1]
    lin[3 * k + 2] = rgb[2]
    Y[k] = luminance(rgb, region.space)
  }
  const sorted = sortedCopy(Y)
  const lo = quantileSorted(sorted, WHITE_QUANTILES.lo)
  const hi = quantileSorted(sorted, WHITE_QUANTILES.hi)
  const used: number[] = []
  for (let k = 0; k < n; k++) if (Y[k] >= lo && Y[k] <= hi) used.push(k)
  if (used.length === 0) return none
  let sr = 0
  let sg = 0
  let sb = 0
  for (const k of used) {
    sr += lin[3 * k]
    sg += lin[3 * k + 1]
    sb += lin[3 * k + 2]
  }
  const linear: Vec3 = [sr / used.length, sg / used.length, sb / used.length]
  const labW = linearToLab(linear, region.space)
  let ss = 0
  for (const k of used) {
    ss += deltaE76(linearToLab([lin[3 * k], lin[3 * k + 1], lin[3 * k + 2]], region.space), labW) ** 2
  }
  return { linear, pixels: n, used: used.length, spread: Math.sqrt(ss / used.length), luminance: luminance(linear, region.space) }
}

export interface BlockMeasurement {
  space: WorkingSpace
  patch: PatchStats
  white: WhiteStats
  /** White-corrected CIELAB (NaN if no white was found). */
  lab: Vec3
}

export function measureBlock(region: PixelRegion, g: BlockGeometry): BlockMeasurement {
  const patch = patchStats(region, sampleRect(g))
  const white = whiteStats(region, whiteBands(g))
  const lab: Vec3 = white.used > 0 ? labRelativeToWhite(patch.linear, white.linear, region.space) : [NaN, NaN, NaN]
  return { space: region.space, patch, white, lab }
}

/**
 * Saturation of the as-shot white, s = C*ab / L* (NaN when there is no white).
 *
 * The camera's white balance leaves the label close to neutral under any reasonable light, so a
 * strongly colored "white" means the click wasn't on the label (cardboard, the blue band, ...).
 */
export function whiteSaturation(m: BlockMeasurement): number {
  const [L, a, b] = linearToLab(m.white.linear, m.space)
  return Math.hypot(a, b) / Math.max(L, 1)
}

/** Did the white bands land on the white label? */
export function whiteIsLabel(m: BlockMeasurement): boolean {
  return m.white.used > 0 && whiteSaturation(m) <= LIMITS.whiteSaturation
}

export function blockWarnings(m: BlockMeasurement, theta: number | null, opts: { spaceFallback?: boolean } = {}): BlockWarning[] {
  const w: BlockWarning[] = []
  if (theta === null || Number.isNaN(theta)) w.push('no-edges')
  else if (Math.abs(theta) > LIMITS.edgeDeg) w.push('edge')
  if (m.patch.spread > LIMITS.spread) w.push('uneven')
  if (m.patch.clipped > LIMITS.clipped) w.push('clipped')
  if (m.white.used < LIMITS.minWhitePixels) w.push('white-few')
  else {
    if (m.white.spread > LIMITS.whiteSpread) w.push('white-uneven')
    if (m.white.luminance < LIMITS.whiteDarkRatio * luminance(m.patch.linear, m.space)) w.push('white-dark')
  }
  if (opts.spaceFallback) w.push('gamut-fallback')
  return w
}
