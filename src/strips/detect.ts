/**
 * Finding the test strip and its 16 pads in a strip photo.
 *
 * The setup: the strip lies roughly upright on a black holder, held near the bottom by a rubber
 * band and lit from above. Measured on the first test session (24-megapixel iPhone photos):
 *   - the strip is ~76–80 px wide and tilted by a few degrees;
 *   - the pads are squares as wide as the strip, one every 1.44 strip widths; between them the
 *     strip's white plastic shows, with a dark shadow line right under each pad's lower edge (it
 *     wanders by up to ±20 px where water collects under a pad);
 *   - the rubber band crosses just below pad 16 (pH), and a short handle sticks out below it;
 *   - the holder's glossy top reflects the light, so near the tip the holder is about as bright
 *     as the strip, while lower down it is black.
 *
 * Steps:
 *   1. In a small copy of the photo (~1,600 px), mark pixels much brighter than whatever lies a
 *      little way to their left and right: the strip, and a white paper strip if one is beside it.
 *   2. Vote for the straight lines through those pixels. The one with colored pads is the strip;
 *      a plain white one running alongside is the paper strip (the white reference).
 *   3. Along the strip, at full resolution: find the rubber band, the strip's lower end and the
 *      shadow lines.
 *   4. Fit evenly spaced shadow lines (pitch and phase) to the ones found, so a missing or extra
 *      line doesn't matter, and count 16 pads up from the band (or from the strip's end).
 */

import type { PixelRegion, Rect } from '../calibration/sample'

export interface Pt {
  x: number
  y: number
}

/** A line x = x0 + slope · y, in photo pixels (the strip is roughly upright). */
export interface StripAxis {
  x0: number
  slope: number
}

export const axisX = (a: StripAxis, y: number): number => a.x0 + a.slope * y

/** Where the 16 pads are: evenly spaced from pad 1's center to pad 16's. */
export interface PadLadder {
  /** Center of pad 1 (Total Hardness, at the strip's tip). */
  first: Pt
  /** Center of pad 16 (pH, next to the handle). */
  last: Pt
  /** Side of a pad (the strip's width), photo pixels. */
  size: number
}

export const PAD_COUNT = 16
/** Pad spacing in strip widths, measured on the first test session. */
export const PITCH_PER_WIDTH = 1.44
/** A pad's shadow line sits this many strip widths below the pad's center. */
export const SHADOW_BELOW_CENTER = 0.55

export interface Detection {
  ladder: PadLadder
  axis: StripAxis
  /** Strip width across the axis, photo pixels. */
  width: number
  /** Pad spacing along y, photo pixels. */
  pitch: number
  /** Share (0–1) of the shadow lines under pads 1–15 found where the ladder puts them. */
  fit: number
  /** Rows the rubber band covers along the strip, if it was found. */
  band: [number, number] | null
  /** The strip's lower end (y). */
  end: number
  /** A plain white strip beside the test strip, to use as the white reference. */
  paper: { axis: StripAxis; width: number } | null
}

export interface RGBAImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** 8-bit encoded value → linear light (sRGB and Display P3 share this curve). */
const LIN = (() => {
  const t = new Float32Array(256)
  for (let i = 0; i < 256; i++) {
    const v = i / 255
    t[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return t
})()

function luma(img: RGBAImage): Float32Array {
  const n = img.width * img.height
  const Y = new Float32Array(n)
  const d = img.data
  for (let i = 0, j = 0; i < n; i++, j += 4) Y[i] = 0.2126 * LIN[d[j]] + 0.7152 * LIN[d[j + 1]] + 0.0722 * LIN[d[j + 2]]
  return Y
}

// ---- Steps 1 and 2: lines of bright pixels with darker surroundings ----

/** Pixels at least this bright that are this many times brighter than the pixels d to each side. */
const RIDGE_MIN_Y = 0.08
const RIDGE_SIDE_RATIO = 0.3

function ridgePoints(Y: Float32Array, w: number, h: number, d: number): { xs: Int32Array; ys: Int32Array } {
  const xs: number[] = []
  const ys: number[] = []
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = d; x < w - d; x++) {
      const v = Y[row + x]
      if (v < RIDGE_MIN_Y) continue
      if (Y[row + x - d] < RIDGE_SIDE_RATIO * v && Y[row + x + d] < RIDGE_SIDE_RATIO * v) {
        xs.push(x)
        ys.push(y)
      }
    }
  }
  return { xs: Int32Array.from(xs), ys: Int32Array.from(ys) }
}

interface Line {
  axis: StripAxis
  support: number
  /** Rows (small image) with inliers. */
  yMin: number
  yMax: number
}

const MAX_SLOPE = 0.45 // ±24°
const SLOPE_STEP = 0.0075

/** The straight line through the most points (a vote over slopes and positions), refined by least squares. */
function voteLine(xs: Int32Array, ys: Int32Array, keep: Uint8Array, w: number, h: number, band: number): Line | null {
  const yc = h / 2
  const bins = Math.ceil(w / 2) + 2
  let best = { support: 0, slope: 0, x: 0 }
  const hist = new Uint32Array(bins)
  for (let b = -MAX_SLOPE; b <= MAX_SLOPE + 1e-9; b += SLOPE_STEP) {
    hist.fill(0)
    for (let k = 0; k < xs.length; k++) {
      if (!keep[k]) continue
      const bin = Math.round((xs[k] - b * (ys[k] - yc)) / 2)
      if (bin >= 0 && bin < bins) hist[bin]++
    }
    for (let i = 1; i < bins - 1; i++) {
      const s = hist[i - 1] + hist[i] + hist[i + 1]
      if (s > best.support) best = { support: s, slope: b, x: i * 2 }
    }
  }
  if (best.support < 20) return null
  // Least squares on the points near the voted line, twice.
  let slope = best.slope
  let x0 = best.x - slope * yc
  let n = 0
  let yMin = Infinity
  let yMax = -Infinity
  for (let pass = 0; pass < 2; pass++) {
    let sy = 0
    let sx = 0
    let syy = 0
    let sxy = 0
    n = 0
    yMin = Infinity
    yMax = -Infinity
    for (let k = 0; k < xs.length; k++) {
      if (!keep[k] || Math.abs(xs[k] - (x0 + slope * ys[k])) > band) continue
      sy += ys[k]
      sx += xs[k]
      syy += ys[k] * ys[k]
      sxy += xs[k] * ys[k]
      n++
      if (ys[k] < yMin) yMin = ys[k]
      if (ys[k] > yMax) yMax = ys[k]
    }
    const den = n * syy - sy * sy
    if (n < 10 || den === 0) return null
    slope = (n * sxy - sx * sy) / den
    x0 = (sx - slope * sy) / n
  }
  return { axis: { x0, slope }, support: n, yMin, yMax }
}

/** Width (small image) of the bright run straddling the line, median over its rows. */
function lineWidth(Y: Float32Array, w: number, line: Line): number {
  const widths: number[] = []
  for (let y = Math.ceil(line.yMin); y <= line.yMax; y += 2) {
    const xc = Math.round(axisX(line.axis, y))
    if (xc < 1 || xc >= w - 1) continue
    const v = Y[y * w + xc]
    if (v < RIDGE_MIN_Y) continue
    let l = xc
    let r = xc
    while (l > 0 && Y[y * w + l - 1] > 0.5 * v) l--
    while (r < w - 1 && Y[y * w + r + 1] > 0.5 * v) r++
    widths.push(r - l + 1)
  }
  widths.sort((a, b) => a - b)
  return widths.length ? widths[widths.length >> 1] * Math.cos(Math.atan(line.axis.slope)) : 0
}

/** Share of the line's rows whose middle is clearly colored (8-bit max − min > 40): pads, not plain white. */
function coloredShare(img: RGBAImage, line: Line, width: number): number {
  let colored = 0
  let rows = 0
  const half = Math.max(1, Math.round(0.2 * width))
  for (let y = Math.ceil(line.yMin); y <= line.yMax; y++) {
    const xc = Math.round(axisX(line.axis, y))
    let r = 0
    let g = 0
    let b = 0
    let n = 0
    for (let x = xc - half; x <= xc + half; x++) {
      if (x < 0 || x >= img.width) continue
      const i = 4 * (y * img.width + x)
      r += img.data[i]
      g += img.data[i + 1]
      b += img.data[i + 2]
      n++
    }
    if (!n) continue
    rows++
    if (Math.max(r, g, b) / n - Math.min(r, g, b) / n > 40) colored++
  }
  return rows ? colored / rows : 0
}

interface Candidate extends Line {
  width: number
  colored: number
}

/** Side offsets to try, as a share of the small image's width (the strip is ~1.8 % of it). */
const RIDGE_OFFSETS = [0.012, 0.018, 0.026, 0.036, 0.05]

function findLines(img: RGBAImage, Y: Float32Array): Candidate[] {
  const { width: w, height: h } = img
  const out: Candidate[] = []
  for (const f of RIDGE_OFFSETS) {
    const d = Math.max(3, Math.round(f * w))
    const { xs, ys } = ridgePoints(Y, w, h, d)
    const keep = new Uint8Array(xs.length).fill(1)
    for (let k = 0; k < 3; k++) {
      const line = voteLine(xs, ys, keep, w, h, Math.max(2, d / 2))
      if (!line) break
      const width = lineWidth(Y, w, line)
      out.push({ ...line, width, colored: coloredShare(img, line, width) })
      // Take this line's points out and look for another (a paper strip beside it).
      for (let i = 0; i < xs.length; i++) if (Math.abs(xs[i] - axisX(line.axis, ys[i])) < Math.max(3, 1.5 * width)) keep[i] = 0
    }
  }
  return out
}

/** A paper strip lies within this slope of the test strip (~2°): it is held by the same band. */
const PAPER_MAX_TILT = 0.035

/**
 * Is this line a white paper strip beside the test strip? It must be plain (no colored pads),
 * nearly parallel, 0.5–5 strip widths wide, clear of the strip, and bright along the strip's
 * whole length (its median luminance ≥ 0.35, and no stretch darker than half of that). Glossy
 * reflections and edges on the holder fail one of these.
 */
function paperLike(Y: Float32Array, w: number, line: Candidate, strip: Candidate): boolean {
  if (line.colored > 0.05) return false
  if (Math.abs(line.axis.slope - strip.axis.slope) > PAPER_MAX_TILT) return false
  if (line.width < 0.5 * strip.width || line.width > 5 * strip.width) return false
  const mid = (strip.yMin + strip.yMax) / 2
  if (Math.abs(axisX(line.axis, mid) - axisX(strip.axis, mid)) <= 1.2 * ((strip.width + line.width) / 2)) return false
  const vals: number[] = []
  for (let y = Math.ceil(strip.yMin); y <= strip.yMax; y++) {
    const x = Math.round(axisX(line.axis, y))
    vals.push(x >= 0 && x < w ? Y[y * w + x] : 0)
  }
  vals.sort((a, b) => a - b)
  const median = vals[vals.length >> 1]
  return median >= 0.35 && vals[Math.floor(0.1 * vals.length)] >= 0.5 * median
}

/** The test strip (colored pads) and, if there is one, a plain white strip running beside it. */
function pickStrip(lines: Candidate[], Y: Float32Array, w: number): { strip: Candidate; paper: Candidate | null } | null {
  const strips = lines.filter((l) => l.colored >= 0.15 && l.width >= 3 && l.yMax - l.yMin > 10 * l.width)
  if (!strips.length) return null
  const strip = strips.reduce((a, b) => (b.support > a.support ? b : a))
  const papers = lines.filter((l) => paperLike(Y, w, l, strip))
  const paper = papers.length ? papers.reduce((a, b) => (b.support > a.support ? b : a)) : null
  return { strip, paper }
}

// ---- Steps 3 and 4: along the strip, at full resolution ----

/** The strip's colors along its axis: per photo row, the mean over the middle half of its width. */
export interface AxisProfile {
  y0: number
  /** Mean 8-bit RGB per row (3 per row). */
  rgb: Float32Array
  /** Linear luminance per row. */
  Y: Float32Array
  /** Share of the holder beside the strip (both sides) that looks like the orange-red rubber band. */
  bandSide: Float32Array
  /** Mean linear luminance beside the strip. */
  sideY: Float32Array
}

export function profileAlong(region: PixelRegion, axis: StripAxis, width: number): AxisProfile {
  const rows = region.height
  const rgb = new Float32Array(rows * 3)
  const Y = new Float32Array(rows)
  const bandSide = new Float32Array(rows)
  const sideY = new Float32Array(rows)
  const d = region.data
  for (let r = 0; r < rows; r++) {
    const y = region.y0 + r + 0.5
    const xc = axisX(axis, y) - region.x0
    let sr = 0
    let sg = 0
    let sb = 0
    let n = 0
    for (let x = Math.round(xc - 0.25 * width); x <= Math.round(xc + 0.25 * width); x++) {
      if (x < 0 || x >= region.width) continue
      const i = 4 * (r * region.width + x)
      sr += d[i]
      sg += d[i + 1]
      sb += d[i + 2]
      n++
    }
    if (n) {
      rgb[3 * r] = sr / n
      rgb[3 * r + 1] = sg / n
      rgb[3 * r + 2] = sb / n
      Y[r] = 0.2126 * LIN[Math.round(sr / n)] + 0.7152 * LIN[Math.round(sg / n)] + 0.0722 * LIN[Math.round(sb / n)]
    }
    let band = 0
    let side = 0
    let sy = 0
    for (const sign of [-1, 1]) {
      for (let k = 1.0; k <= 2.2; k += 0.1) {
        const x = Math.round(xc + sign * k * width)
        if (x < 0 || x >= region.width) continue
        const i = 4 * (r * region.width + x)
        const R = d[i]
        const G = d[i + 1]
        const B = d[i + 2]
        side++
        sy += 0.2126 * LIN[R] + 0.7152 * LIN[G] + 0.0722 * LIN[B]
        if (R > 140 && R - B > 90 && R - G > 40) band++
      }
    }
    bandSide[r] = side ? band / side : 0
    sideY[r] = side ? sy / side : 0
  }
  return { y0: region.y0, rgb, Y, bandSide, sideY }
}

/**
 * The rubber band: the run of rows, between `from` and `to`, where most of the holder beside the
 * strip is orange-red, between 0.15 and 2 strip widths tall (the band is ~0.6–0.9). Of several,
 * the lowest. Limiting the search to the strip keeps out a warm-lit cardboard floor.
 */
function findBand(p: AxisProfile, width: number, from: number, to: number): [number, number] | null {
  let best: [number, number] | null = null
  let start = -1
  const r0 = Math.max(0, Math.floor(from - p.y0))
  const r1 = Math.min(p.Y.length, Math.ceil(to - p.y0))
  for (let r = r0; r <= r1; r++) {
    const on = r < r1 && p.bandSide[r] >= 0.5
    if (on && start < 0) start = r
    if (!on && start >= 0) {
      const len = r - start
      if (len >= 0.15 * width && len <= 2 * width) best = [start, r]
      start = -1
    }
  }
  return best ? [p.y0 + best[0], p.y0 + best[1]] : null
}

/** The strip's lower end: the last row that still stands out from the dark holder (the handle, below the band). */
function findEnd(p: AxisProfile): number {
  for (let r = p.Y.length - 1; r >= 0; r--) {
    if (p.Y[r] > 0.1 && p.sideY[r] < 0.35 * p.Y[r]) return p.y0 + r + 1
  }
  return p.y0
}

/** Shadow lines: sharp dips well below the brightest row within ±0.4 strip widths. */
function findDips(p: AxisProfile, width: number, until: number): number[] {
  const n = p.Y.length
  const sm = new Float32Array(n)
  for (let r = 0; r < n; r++) sm[r] = (p.Y[Math.max(0, r - 1)] + p.Y[r] + p.Y[Math.min(n - 1, r + 1)]) / 3
  const win = Math.max(3, Math.round(0.4 * width))
  const dips: number[] = []
  for (let r = win; r < n - win; r++) {
    if (p.y0 + r >= until) break
    let max = 0
    let min = Infinity
    for (let k = r - win; k <= r + win; k++) {
      if (sm[k] > max) max = sm[k]
      if (sm[k] < min) min = sm[k]
    }
    if (sm[r] !== min || sm[r] > 0.75 * max) continue
    if (dips.length && p.y0 + r + 0.5 - dips[dips.length - 1] < 0.4 * width) continue
    dips.push(p.y0 + r + 0.5)
  }
  return dips
}

/** Evenly spaced lines (pitch, phase) that the most dips sit on; each line counts once. */
export function fitLattice(dips: readonly number[], width: number): { pitch: number; phase: number; score: number } {
  const p0 = PITCH_PER_WIDTH * width
  let best = { pitch: p0, phase: 0, score: -1 }
  const hits = new Map<number, number>()
  for (let pitch = 0.85 * p0; pitch <= 1.15 * p0; pitch += 0.25) {
    const sigma = 0.07 * pitch
    for (let phase = 0; phase < pitch; phase += 0.5) {
      hits.clear()
      for (const d of dips) {
        const n = Math.round((d - phase) / pitch)
        const r = d - (phase + n * pitch)
        const s = Math.exp(-0.5 * (r / sigma) ** 2)
        if (s > (hits.get(n) ?? 0)) hits.set(n, s)
      }
      let score = 0
      for (const s of hits.values()) score += s
      if (score > best.score) best = { pitch, phase, score }
    }
  }
  return best
}

/** Rows of the full photo to read for the strip: its axis ± 2.5 widths, top to bottom of the photo. */
export function stripRect(axis: StripAxis, width: number, photoW: number, photoH: number): Rect {
  const xa = axisX(axis, 0)
  const xb = axisX(axis, photoH)
  return {
    x0: Math.max(0, Math.floor(Math.min(xa, xb) - 2.5 * width)),
    y0: 0,
    x1: Math.min(photoW, Math.ceil(Math.max(xa, xb) + 2.5 * width)),
    y1: photoH,
  }
}

/**
 * Find the strip and place its 16 pads. `small` is a reduced copy of the photo, `scale` the
 * photo's size over the copy's, and `read` returns full-resolution pixels of a rectangle.
 * Returns null when no strip with colored pads is found.
 */
export function detectStrip(small: RGBAImage, scale: number, photoW: number, photoH: number, read: (r: Rect) => PixelRegion): Detection | null {
  const Ys = luma(small)
  const picked = pickStrip(findLines(small, Ys), Ys, small.width)
  if (!picked) return null
  const { strip, paper } = picked
  // Into photo pixels (the small image's pixel centers sit at (i + 0.5) · scale).
  const toPhoto = (a: StripAxis): StripAxis => ({ x0: (a.x0 + 0.5) * scale - 0.5 * a.slope * scale, slope: a.slope })
  const axis = toPhoto(strip.axis)
  const width = strip.width * scale
  const region = read(stripRect(axis, width, photoW, photoH))
  const prof = profileAlong(region, axis, width)
  const end = findEnd(prof)
  const middle = ((strip.yMin + strip.yMax) / 2 + 0.5) * scale
  const band = findBand(prof, width, middle, end + 2 * width)
  const dips = findDips(prof, width, band ? band[0] : end)
  const { pitch, phase } = fitLattice(dips, width)
  // Pad 16 sits just above the band (its center ~0.6 widths above the band's top edge); with no
  // band, ~2 widths above the strip's end.
  const target = band ? band[0] - 0.6 * width : end - 2 * width
  const lineOf = (center: number) => center + SHADOW_BELOW_CENTER * width
  const n16 = Math.round((lineOf(target) - phase) / pitch)
  const c16 = phase + n16 * pitch - SHADOW_BELOW_CENTER * width
  const c1 = c16 - (PAD_COUNT - 1) * pitch
  let matched = 0
  for (let k = 0; k < PAD_COUNT - 1; k++) {
    const line = lineOf(c1 + k * pitch)
    if (dips.some((d) => Math.abs(d - line) <= 0.15 * pitch)) matched++
  }
  return {
    ladder: {
      first: { x: axisX(axis, c1), y: c1 },
      last: { x: axisX(axis, c16), y: c16 },
      size: width,
    },
    axis,
    width,
    pitch,
    fit: matched / (PAD_COUNT - 1),
    band,
    end,
    paper: paper ? { axis: toPhoto(paper.axis), width: paper.width * scale } : null,
  }
}
