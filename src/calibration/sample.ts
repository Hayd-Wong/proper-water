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
 * so find the paper's level (a window centred on it, see paperWindow, which also drops glare) and
 * average its pixels in linear light. The bands above and below are measured separately first:
 * one with something printed in it is left out (see blockWhite).
 *
 * Correction. lab = Lab(adaptToWhite(XYZ_sample, XYZ_white)): a Bradford chromatic adaptation in
 * linear light (see color/spaces.ts), so the label white becomes L* 100, a* = b* = 0 whatever the
 * exposure, color cast or shading were, and the result doesn't depend on sRGB vs Display P3.
 */

import { deltaE76 } from '../color/deltaE'
import { LINEAR_8BIT, RGB_TO_XYZ, labRelativeToWhite, linearToLab, luminance, xyzToLab, type Vec3, type WorkingSpace } from '../color/spaces'
import { mulMatVec } from '../lib/mat3'
import { median, quantileSorted, sortedCopy } from '../lib/stats'
import type { BlockWarning, WhiteFrom } from './types'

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
/**
 * Finding the paper in a white band: start at the 75th percentile of luminance, then take the
 * mean ± PAPER_K σ of the pixels inside the window, a few times over. The window stays centred on
 * the paper's own level, so pixel noise doesn't push the white up, while printed text (darker)
 * and glare (brighter) fall outside it. The window is never narrower than ±PAPER_MIN_WIDTH.
 */
export const PAPER_K = 2.5
export const PAPER_MIN_WIDTH = 0.01
/** A ±2.5 σ window keeps 95.5 % of a normal distribution's standard deviation. */
const PAPER_TRUNCATION = 0.955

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
  return patchStatsAt(region, pixelOffsets(region, rect), keep)
}

/** patchStats over any set of pixels (byte offsets into region.data). */
export function patchStatsAt(region: PixelRegion, offs: readonly number[], keep = KEEP_FRACTION): PatchStats {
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
  /**
   * How uneven the white is: RMS ΔE76 between small areas of the band (a 4 × 2 grid per band)
   * and the overall white. Pixel noise averages out in each area, so this tracks shadows,
   * gradients and stray printing, and doesn't grow with the photo's resolution.
   */
  spread: number
  luminance: number
  from: WhiteFrom
  /** Share of the white pixels used with a channel at 251–255: the white itself is overexposed. */
  clipped: number
}

/** Each band is split into this grid of areas to measure how even the white is. */
export const WHITE_CELLS = { cols: 4, rows: 2 } as const
/**
 * The two bands sit about 1.5 block heights apart. The light falls off by only ~3–4 % over that
 * distance in the bottle photos, so a band more than 8 % darker than the other has something
 * printed in it (the next row's labels or range box, the blue band under the last row) and is
 * left out.
 */
export const WHITE_BANDS_AGREE = 0.92
/**
 * A band that is uneven (spread above this) and more than twice as uneven as the other is left
 * out too: typically a click a little off center puts the block's own blurred edge in it.
 * Clean bands measured 1–3 in the 24-megapixel bottle photos.
 */
export const WHITE_BAND_MAX_SPREAD = 3

/** The luminance window holding the paper's pixels (see PAPER_K). */
export function paperWindow(Y: ArrayLike<number>): [number, number] {
  const sorted = sortedCopy(Y)
  let c = quantileSorted(sorted, 0.75)
  // First σ: median absolute deviation of the brighter half from c (the paper is the bright majority).
  const dev = sortedCopy(Array.from(sorted.subarray(Math.floor(sorted.length / 2)), (v) => Math.abs(v - c)))
  let sd = 1.4826 * quantileSorted(dev, 0.5)
  const half = () => Math.max(PAPER_K * sd, PAPER_MIN_WIDTH * c)
  for (let it = 0; it < 4; it++) {
    const lo = c - half()
    const hi = c + half()
    let sum = 0
    let sum2 = 0
    let n = 0
    for (let k = 0; k < Y.length; k++) {
      const v = Y[k]
      if (v < lo || v > hi) continue
      sum += v
      sum2 += v * v
      n++
    }
    if (n < 2) break
    c = sum / n
    sd = Math.sqrt(Math.max(0, sum2 / n - c * c)) / PAPER_TRUNCATION
  }
  return [c - half(), c + half()]
}

/** The label white in the given bands: mean of the paper's pixels (see paperWindow). */
export function whiteStats(region: PixelRegion, rects: Rect[], from: WhiteFrom = 'both'): WhiteStats {
  const offs: number[] = []
  const cell: number[] = []
  const { cols, rows } = WHITE_CELLS
  rects.forEach((r, ri) => {
    const w = r.x1 - r.x0
    const h = r.y1 - r.y0
    for (const o of pixelOffsets(region, r)) {
      const p = o / 4
      const x = region.x0 + (p % region.width) + 0.5
      const y = region.y0 + Math.floor(p / region.width) + 0.5
      const cx = Math.min(cols - 1, Math.floor(((x - r.x0) / w) * cols))
      const cy = Math.min(rows - 1, Math.floor(((y - r.y0) / h) * rows))
      offs.push(o)
      cell.push((ri * rows + cy) * cols + cx)
    }
  })
  return whiteStatsAt(region, offs, cell, rects.length * rows * cols, from)
}

/**
 * whiteStats over any set of pixels (byte offsets into region.data), each tagged with the small
 * area (cell, 0 to nCells − 1) it belongs to for measuring unevenness.
 */
export function whiteStatsAt(region: PixelRegion, offs: readonly number[], cell: readonly number[], nCells: number, from: WhiteFrom = 'both'): WhiteStats {
  const n = offs.length
  const none: WhiteStats = { linear: [NaN, NaN, NaN], pixels: n, used: 0, spread: NaN, luminance: NaN, from, clipped: 0 }
  if (n === 0) return none
  const d = region.data
  const lin = new Float64Array(n * 3)
  const Y = new Float64Array(n)
  const high = new Uint8Array(n)
  for (let k = 0; k < n; k++) {
    const o = offs[k]
    if (d[o] >= 251 || d[o + 1] >= 251 || d[o + 2] >= 251) high[k] = 1
    const rgb: Vec3 = [LINEAR_8BIT[d[o]], LINEAR_8BIT[d[o + 1]], LINEAR_8BIT[d[o + 2]]]
    lin[3 * k] = rgb[0]
    lin[3 * k + 1] = rgb[1]
    lin[3 * k + 2] = rgb[2]
    Y[k] = luminance(rgb, region.space)
  }
  const [lo, hi] = paperWindow(Y)
  const cellSum = new Float64Array(nCells * 3)
  const cellCount = new Uint32Array(nCells)
  let sr = 0
  let sg = 0
  let sb = 0
  let used = 0
  let clipped = 0
  for (let k = 0; k < n; k++) {
    if (Y[k] < lo || Y[k] > hi) continue
    clipped += high[k]
    sr += lin[3 * k]
    sg += lin[3 * k + 1]
    sb += lin[3 * k + 2]
    used++
    const c = cell[k]
    cellSum[3 * c] += lin[3 * k]
    cellSum[3 * c + 1] += lin[3 * k + 1]
    cellSum[3 * c + 2] += lin[3 * k + 2]
    cellCount[c]++
  }
  if (used === 0) return none
  const linear: Vec3 = [sr / used, sg / used, sb / used]
  const labW = linearToLab(linear, region.space)
  let ss = 0
  let cells = 0
  for (let c = 0; c < nCells; c++) {
    if (cellCount[c] < 3) continue
    const m = cellCount[c]
    ss += deltaE76(linearToLab([cellSum[3 * c] / m, cellSum[3 * c + 1] / m, cellSum[3 * c + 2] / m], region.space), labW) ** 2
    cells++
  }
  return { linear, pixels: n, used, spread: cells ? Math.sqrt(ss / cells) : 0, luminance: luminance(linear, region.space), from, clipped: clipped / used }
}

/**
 * The white for a block: both bands together, unless one has something in it, in which case only
 * the other. A band is left out when it is clearly darker than the other (WHITE_BANDS_AGREE), or
 * uneven and much more uneven than the other (WHITE_BAND_MAX_SPREAD).
 */
export function blockWhite(region: PixelRegion, g: BlockGeometry): WhiteStats {
  const [a, b] = whiteBands(g)
  return chooseWhite(whiteStats(region, [a], 'above'), whiteStats(region, [b], 'below'), () => whiteStats(region, [a, b], 'both'))
}

/**
 * Given the white measured above and below something, the one to use: both together (from
 * `both()`), unless one is clearly darker or much more uneven than the other (see blockWhite).
 */
export function chooseWhite(above: WhiteStats, below: WhiteStats, both: () => WhiteStats): WhiteStats {
  if (above.used === 0 || below.used === 0) return above.used ? above : below.used ? below : { ...above, from: 'both' }
  const darker = Math.min(above.luminance, below.luminance) / Math.max(above.luminance, below.luminance)
  if (darker < WHITE_BANDS_AGREE) return above.luminance > below.luminance ? above : below
  const [even, uneven] = above.spread <= below.spread ? [above, below] : [below, above]
  if (uneven.spread > WHITE_BAND_MAX_SPREAD && uneven.spread > 2 * even.spread) return even
  return both()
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
  const white = blockWhite(region, g)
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
