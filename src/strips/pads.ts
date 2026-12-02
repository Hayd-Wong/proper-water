/**
 * Measuring the 16 pads of a strip photo.
 *
 * Each pad is sampled on its center 60 % (its edges and the shadow under it stay out) with the
 * same trimmed mean as the chart blocks, so glare on the wet surface and stray texture drop out.
 *
 * The white reference for each pad, best first:
 *   1. white points clicked on the photo, interpolated along the strip to the pad's height;
 *   2. a white paper strip beside the test strip (found by the detector), at the pad's height;
 *   3. the strip's own plastic, which shows between every two pads. Wet plastic is a little
 *      bluer than paper (Δb* ≈ −4 on the first session), so these readings are flagged as
 *      approximate;
 *   4. none: the colors as photographed, flagged as uncorrected.
 * Paper and plastic are measured at every pad (or gap) and then smoothed into one white trend
 * along the strip: samples that are colored or clearly darker than the rest (a water meniscus
 * tinted by the pad next to it, a shadow) are dropped, and a straight line per channel is fitted
 * against position, which also follows the light's falloff from the top of the strip to the
 * bottom. So one bad gap can't spoil a pad.
 */

import { LIMITS, WHITE_CELLS, patchStatsAt, whiteStatsAt, type PixelRegion, type Rect, type WhiteStats } from '../calibration/sample'
import { deltaE76 } from '../color/deltaE'
import { labRelativeToWhite, linearToLab, luminance, type Vec3, type WorkingSpace } from '../color/spaces'
import { median } from '../lib/stats'
import { PAD_COUNT, axisX, type PadLadder, type Pt, type StripAxis } from './detect'

export type WhiteSource = 'points' | 'paper' | 'plastic' | 'none'

export type PadWarning = 'clipped' | 'uneven' | 'white-plastic' | 'uncorrected' | 'white-uneven' | 'white-clipped' | 'gamut-fallback'

export const PAD_WARNINGS: readonly PadWarning[] = ['clipped', 'uneven', 'white-plastic', 'uncorrected', 'white-uneven', 'white-clipped', 'gamut-fallback']

export interface PadReading {
  /** White-corrected CIELAB; the color as photographed when there is no white (warning 'uncorrected'). */
  lab: Vec3
  /** CIELAB as photographed. */
  labRaw: Vec3
  /** Mean linear RGB of the kept pixels. */
  linear: Vec3
  /** Linear RGB of the white used, or null. */
  white: Vec3 | null
  whiteSource: WhiteSource
  space: WorkingSpace
  pixels: number
  kept: number
  spread: number
  clipped: number
  warnings: PadWarning[]
}

export interface WhitePoint {
  x: number
  y: number
}

/** Share of a pad's side sampled (the center 60 %). */
export const PAD_SAMPLE = 0.6
/** Across the strip, only the middle half of the plastic between pads is used as white. */
const GAP_ACROSS = 0.25
/** Keep this share of a pad's side clear of its edges when taking the plastic above and below. */
const GAP_MARGIN = 0.04
/** Clicked white points are measured over a square this share of a pad's side either way. */
const POINT_HALF = 0.35

/** Where each pad is: the ladder spaced evenly, plus any nudges, and the strip's directions. */
export interface PadFrame {
  centers: Pt[]
  /** Unit vector along the strip, from pad 1 toward pad 16. */
  u: Pt
  /** Unit vector across the strip. */
  v: Pt
  /** Distance between neighbouring pads. */
  pitch: number
  size: number
}

export function padFrame(ladder: PadLadder, nudges: readonly (Pt | null)[] = []): PadFrame {
  const { first, last, size } = ladder
  const dx = last.x - first.x
  const dy = last.y - first.y
  const len = Math.hypot(dx, dy) || 1
  const u = { x: dx / len, y: dy / len }
  const centers = Array.from({ length: PAD_COUNT }, (_, k) => {
    const f = k / (PAD_COUNT - 1)
    const n = nudges[k]
    return { x: first.x + f * dx + (n?.x ?? 0), y: first.y + f * dy + (n?.y ?? 0) }
  })
  return { centers, u, v: { x: -u.y, y: u.x }, pitch: len / (PAD_COUNT - 1), size }
}

/** The four corners of a box a ∈ [a0, a1] along u and b ∈ [b0, b1] along v around c. */
export function boxCorners(c: Pt, u: Pt, v: Pt, a0: number, a1: number, b0: number, b1: number): Pt[] {
  return [
    [a0, b0],
    [a0, b1],
    [a1, b1],
    [a1, b0],
  ].map(([a, b]) => ({ x: c.x + a * u.x + b * v.x, y: c.y + a * u.y + b * v.y }))
}

/** Pixel-aligned bounds of some points, grown by `pad`. */
export function boundsOf(pts: readonly Pt[], pad = 0): Rect {
  return {
    x0: Math.floor(Math.min(...pts.map((p) => p.x)) - pad),
    y0: Math.floor(Math.min(...pts.map((p) => p.y)) - pad),
    x1: Math.ceil(Math.max(...pts.map((p) => p.x)) + pad),
    y1: Math.ceil(Math.max(...pts.map((p) => p.y)) + pad),
  }
}

/**
 * Pixels whose centers fall in a box (see boxCorners), as byte offsets into region.data, each
 * tagged with its area in a cols × rows grid (cols across the strip, rows along it).
 */
export function boxPixels(region: PixelRegion, c: Pt, u: Pt, v: Pt, a: [number, number], b: [number, number], cols = 1, rows = 1): { offs: number[]; cell: number[] } {
  const r = boundsOf(boxCorners(c, u, v, a[0], a[1], b[0], b[1]))
  const offs: number[] = []
  const cell: number[] = []
  const x0 = Math.max(r.x0, region.x0)
  const x1 = Math.min(r.x1, region.x0 + region.width)
  const y0 = Math.max(r.y0, region.y0)
  const y1 = Math.min(r.y1, region.y0 + region.height)
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const dx = x + 0.5 - c.x
      const dy = y + 0.5 - c.y
      const pa = dx * u.x + dy * u.y
      const pb = dx * v.x + dy * v.y
      if (pa < a[0] || pa >= a[1] || pb < b[0] || pb >= b[1]) continue
      offs.push(4 * ((y - region.y0) * region.width + (x - region.x0)))
      const col = Math.min(cols - 1, Math.floor(((pb - b[0]) / (b[1] - b[0])) * cols))
      const row = Math.min(rows - 1, Math.floor(((pa - a[0]) / (a[1] - a[0])) * rows))
      cell.push(row * cols + col)
    }
  }
  return { offs, cell }
}

/** Area within which each pad is sampled. */
export function padSampleBox(frame: PadFrame, k: number): Pt[] {
  const h = (PAD_SAMPLE * frame.size) / 2
  return boxCorners(frame.centers[k], frame.u, frame.v, -h, h, -h, h)
}

/** The plastic between pads k and k + 1 (k = 0–14): its center and its extent along the strip. */
export function gapBox(frame: PadFrame, k: number): { center: Pt; along: [number, number]; across: [number, number] } {
  const a = frame.centers[k]
  const b = frame.centers[k + 1]
  const half = Math.max(1, (frame.pitch - frame.size) / 2 - GAP_MARGIN * frame.size)
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    along: [-half, half],
    across: [-GAP_ACROSS * frame.size, GAP_ACROSS * frame.size],
  }
}

/** Position along the strip, measured from pad 1's center toward pad 16. */
const along = (frame: PadFrame, p: Pt) => (p.x - frame.centers[0].x) * frame.u.x + (p.y - frame.centers[0].y) * frame.u.y

/** Samples darker than this share of the median sample are left out (a meniscus, a shadow). */
const TREND_MIN_LUMINANCE = 0.85

export interface WhiteTrend {
  at(t: number): Vec3
  /** RMS ΔE76 of the samples kept about the trend: how uneven the white is along the strip. */
  spread: number
  /** Median share of clipped pixels in the samples kept. */
  clipped: number
  used: number
}

/**
 * One white along the strip from samples at several positions (see the header): drop samples
 * that aren't white or are clearly darker than the rest, fit a straight line per channel against
 * position, drop samples far off it and fit again. Holds the end values beyond the samples.
 */
export function whiteTrend(samples: readonly { t: number; w: WhiteStats }[], space: WorkingSpace): WhiteTrend | null {
  const ok = samples.filter((s) => usable(s.w, space))
  if (!ok.length) return null
  const mid = median(ok.map((s) => s.w.luminance))
  let pts = ok.filter((s) => s.w.luminance >= TREND_MIN_LUMINANCE * mid)
  const fit = (list: typeof pts) => {
    const n = list.length
    const tm = list.reduce((s, p) => s + p.t, 0) / n
    const stt = list.reduce((s, p) => s + (p.t - tm) ** 2, 0)
    return [0, 1, 2].map((c) => {
      const m = list.reduce((s, p) => s + p.w.linear[c], 0) / n
      const slope = n >= 3 && stt > 0 ? list.reduce((s, p) => s + (p.t - tm) * (p.w.linear[c] - m), 0) / stt : 0
      return { m, slope, tm }
    })
  }
  const evalAt = (f: ReturnType<typeof fit>, t: number): Vec3 => f.map(({ m, slope, tm }) => Math.max(1e-6, m + slope * (t - tm))) as Vec3
  let f = fit(pts)
  if (pts.length >= 5) {
    const dev = pts.map((p) => Math.abs(luminance(p.w.linear, space) - luminance(evalAt(f, p.t), space)))
    const mad = median(dev)
    const keep = pts.filter((_, i) => dev[i] <= Math.max(3 * mad, 0.02 * mid))
    if (keep.length >= 3 && keep.length < pts.length) {
      pts = keep
      f = fit(pts)
    }
  }
  const tMin = Math.min(...pts.map((p) => p.t))
  const tMax = Math.max(...pts.map((p) => p.t))
  const at = (t: number) => evalAt(f, Math.min(tMax, Math.max(tMin, t)))
  const spread = Math.sqrt(pts.reduce((s, p) => s + deltaE76(linearToLab(p.w.linear, space), linearToLab(at(p.t), space)) ** 2, 0) / pts.length)
  return { at, spread, clipped: median(pts.map((p) => p.w.clipped)), used: pts.length }
}

function whiteIn(region: PixelRegion, c: Pt, u: Pt, v: Pt, a: [number, number], b: [number, number], from: WhiteStats['from'] = 'both'): WhiteStats {
  const { cols, rows } = WHITE_CELLS
  const px = boxPixels(region, c, u, v, a, b, cols, rows)
  return whiteStatsAt(region, px.offs, px.cell, cols * rows, from)
}

/** A strongly colored "white" (C*ab / L* above the limit) isn't white: something else was measured. */
function usable(w: WhiteStats, space: WorkingSpace): boolean {
  if (w.used === 0) return false
  const [L, a, b] = linearToLab(w.linear, space)
  return Math.hypot(a, b) / Math.max(L, 1) <= LIMITS.whiteSaturation
}

/** The white along the strip from clicked points: linear interpolation by position along the strip. */
function pointWhites(frame: PadFrame, points: readonly { t: number; white: Vec3 }[]): Vec3[] {
  const sorted = [...points].sort((p, q) => p.t - q.t)
  return frame.centers.map((c) => {
    const t = (c.x - frame.centers[0].x) * frame.u.x + (c.y - frame.centers[0].y) * frame.u.y
    if (t <= sorted[0].t) return sorted[0].white
    const last = sorted[sorted.length - 1]
    if (t >= last.t) return last.white
    const j = sorted.findIndex((p) => p.t > t)
    const p = sorted[j - 1]
    const q = sorted[j]
    const f = (t - p.t) / (q.t - p.t)
    return [0, 1, 2].map((i) => p.white[i] + f * (q.white[i] - p.white[i])) as Vec3
  })
}

export interface WhiteOptions {
  points?: readonly WhitePoint[]
  paper?: { axis: StripAxis; width: number } | null
}

/** Rectangle of the photo that measurePads needs for the pads and the plastic around them. */
export function padsRect(frame: PadFrame): Rect {
  const ends = [frame.centers[0], frame.centers[PAD_COUNT - 1]]
  return boundsOf(ends, frame.pitch + frame.size)
}

/**
 * Measure all 16 pads. `read` returns photo pixels for a rectangle, in the color space the
 * values should be read in; `spaceFallback` says that isn't the photo's own space.
 */
export function measurePads(
  read: (r: Rect) => PixelRegion,
  frame: PadFrame,
  white: WhiteOptions = {},
  opts: { spaceFallback?: boolean } = {},
): PadReading[] {
  const strip = read(padsRect(frame))
  const space = strip.space
  const { u, v, size } = frame

  // White from clicked points, if any can be used.
  let fromPoints: Vec3[] | null = null
  if (white.points?.length) {
    const measured = white.points.flatMap((p) => {
      const h = POINT_HALF * size
      const region = read(boundsOf([p], h + 2))
      const w = whiteIn(region, p, u, v, [-h, h], [-h, h])
      if (!usable(w, space)) return []
      const t = (p.x - frame.centers[0].x) * u.x + (p.y - frame.centers[0].y) * u.y
      return [{ t, white: w.linear }]
    })
    if (measured.length) fromPoints = pointWhites(frame, measured)
  }

  // Otherwise a white trend along the strip: from a paper strip beside it, else from the plastic
  // between the pads.
  let trend: WhiteTrend | null = null
  let source: WhiteSource = fromPoints ? 'points' : 'none'
  const paper = white.paper
  if (!fromPoints && paper) {
    const pts = frame.centers.map((c) => ({ x: axisX(paper.axis, c.y), y: c.y }))
    const region = read(boundsOf(pts, frame.pitch + paper.width))
    const samples = pts.map((pc) => ({
      t: along(frame, pc),
      w: whiteIn(region, pc, u, v, [-0.45 * frame.pitch, 0.45 * frame.pitch], [-0.3 * paper.width, 0.3 * paper.width]),
    }))
    trend = whiteTrend(samples, space)
    if (trend) source = 'paper'
  }
  if (!fromPoints && !trend) {
    const samples = Array.from({ length: PAD_COUNT - 1 }, (_, k) => {
      const g = gapBox(frame, k)
      return { t: along(frame, g.center), w: whiteIn(strip, g.center, u, v, g.along, g.across) }
    })
    trend = whiteTrend(samples, space)
    if (trend) source = 'plastic'
  }

  const h = (PAD_SAMPLE * size) / 2

  return frame.centers.map((c, k) => {
    const px = boxPixels(strip, c, u, v, [-h, h], [-h, h])
    const patch = patchStatsAt(strip, px.offs)
    const whiteLinear: Vec3 | null = fromPoints ? fromPoints[k] : trend ? trend.at(along(frame, c)) : null
    const warnings: PadWarning[] = []
    if (patch.clipped > LIMITS.clipped) warnings.push('clipped')
    if (patch.spread > LIMITS.spread) warnings.push('uneven')
    if (source === 'plastic') warnings.push('white-plastic')
    if (source === 'none') warnings.push('uncorrected')
    if (trend && trend.spread > LIMITS.whiteSpread) warnings.push('white-uneven')
    if (trend && trend.clipped > LIMITS.clipped) warnings.push('white-clipped')
    if (opts.spaceFallback) warnings.push('gamut-fallback')
    return {
      lab: whiteLinear ? labRelativeToWhite(patch.linear, whiteLinear, space) : patch.labRaw,
      labRaw: patch.labRaw,
      linear: patch.linear,
      white: whiteLinear,
      whiteSource: source,
      space,
      pixels: patch.pixels,
      kept: patch.kept,
      spread: patch.spread,
      clipped: patch.clipped,
      warnings,
    }
  })
}
