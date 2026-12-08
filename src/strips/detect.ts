/**
 * Finding the test strip and its 16 pads in a strip photo. Two setups are handled: a strip on a
 * black holder under a rubber band (the first test session), and a strip lying on white paper
 * (the second); see detectStrip.
 *
 * On the holder: the strip lies roughly upright on a black holder, held near the bottom by a rubber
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
 *
 * On paper: the strip lies upright on white (often lined) paper, with no holder or band, so it
 * isn't brighter than its surroundings and has no shadow lines under its pads. Measured on the
 * second test session (12-megapixel iPhone photos, in a box under a tinted light):
 *   - the strip is ~44–48 px wide, sometimes bent a little, with its shadow along one edge;
 *   - the pads come one every ~1.45–1.55 strip widths, and the wet plastic between them is the
 *     brightest thing along the strip (brighter than the matte pads and the paper);
 *   - the paper's printed lines run beside and under the strip, about two strip widths apart.
 * Steps (detectOnPaper):
 *   1. In the small copy, mark pixels whose color differs from the paper a little way to their left
 *      and right, where those two agree. The difference is a per-channel ratio, so a tinted light
 *      or another exposure doesn't change it. Colored pads come out as solid blobs; printed lines
 *      and the edge shadow are too thin to count.
 *   2. The pads are the longest row of similar-sized, squarish blobs on one straight line.
 *   3. Along that line, at full resolution: fit evenly spaced bright gaps (pitch and phase), take
 *      the 16 positions that stand out most from the plastic around them (pad 1 at the top), then
 *      re-center the line on the plastic at each gap, and repeat.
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

// ---- The second setup: a strip lying on white paper ----

/** Side offsets for marking pads on paper, as a share of the small image's width (the strip is ~1.6 %). */
const PAPER_OFFSETS = [0.012, 0.018, 0.026]
/** A pad differs from the paper by more than this ln-ratio (~28 %) in some channel… */
const PAD_VS_PAPER = 0.25
/** …while the paper on its two sides agrees within this (~13 %)… */
const PAPER_SIDES_AGREE = 0.12
/**
 * …and is paper: at least this share as bright as the photo's paper, taken as its 80th-percentile
 * luminance. A floor or box wall the strip's handle reaches onto is darker, so the handle there
 * isn't taken for a pad.
 */
const PAPER_SIDE_SHARE = 0.6
const PAPER_PERCENTILE = 0.8
const LOG_EPS = 0.02
/** ln(linear value + ε) per channel. */
function logChannels(img: RGBAImage): [Float32Array, Float32Array, Float32Array] {
  const n = img.width * img.height
  const out: [Float32Array, Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c][i] = Math.log(LIN[img.data[4 * i + c]] + LOG_EPS)
  return out
}

/** Pixels that differ from the paper at ±d on both sides, where both sides are paper and agree. */
function padMask(img: RGBAImage, Y: Float32Array): Uint8Array {
  const { width: w, height: h } = img
  const [lr, lg, lb] = logChannels(img)
  const sample: number[] = []
  for (let i = 0; i < Y.length; i += 7) sample.push(Y[i])
  sample.sort((a, b) => a - b)
  const minSide = PAPER_SIDE_SHARE * sample[Math.floor(PAPER_PERCENTILE * (sample.length - 1))]
  const diff = (a: number, b: number) => Math.max(Math.abs(lr[a] - lr[b]), Math.abs(lg[a] - lg[b]), Math.abs(lb[a] - lb[b]))
  const stands = (p: number, l: number, r: number) => diff(p, l) >= PAD_VS_PAPER && diff(p, r) >= PAD_VS_PAPER
  const mask = new Uint8Array(w * h)
  for (const f of PAPER_OFFSETS) {
    const d = Math.max(3, Math.round(f * w))
    for (let y = 0; y < h; y++) {
      const row = y * w
      for (let x = d + 1; x < w - d - 1; x++) {
        const p = row + x
        if (mask[p]) continue
        const l = p - d
        const r = p + d
        if (Y[l] < minSide || Y[r] < minSide || diff(l, r) > PAPER_SIDES_AGREE) continue
        // The pixels either side must stand out too: a printed line is too thin for that.
        if (stands(p, l, r) && stands(p - 1, l, r) && stands(p + 1, l, r)) mask[p] = 1
      }
    }
  }
  return mask
}

function median(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b)
  return s[s.length >> 1]
}

/** Half the width of the band the pads are looked for in, as a share of the small image's width (~half a strip). */
const BAND_HALF = 0.007
/** The band must hold at least this many marked pixels (a few pads' worth). */
const MIN_BAND_PIXELS = 150

interface PadBand {
  axis: StripAxis
  /** Rows most of the band's marked pixels lie between (10th to 90th percentile), small-image pixel rows. */
  yMin: number
  yMax: number
  count: number
}

/**
 * The straight band, about a strip wide, that holds the most marked pixels: the strip's pads. A
 * vote over slopes and positions, like voteLine but counting a whole band, so a speckled mask or
 * a slightly bent strip still adds up; then a line fitted through the pixels in the band.
 */
function padBand(mask: Uint8Array, w: number, h: number): PadBand | null {
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const x = i % w
    xs.push(x)
    ys.push((i - x) / w)
  }
  if (xs.length < MIN_BAND_PIXELS) return null
  const yc = h / 2
  const half = Math.max(2, Math.round(BAND_HALF * w))
  const span = 2 * half + 1
  const hist = new Uint32Array(w + 2 * half + 2)
  let best = { n: 0, slope: 0, x: 0 }
  for (let b = -MAX_SLOPE; b <= MAX_SLOPE + 1e-9; b += SLOPE_STEP) {
    hist.fill(0)
    for (let k = 0; k < xs.length; k++) {
      const bin = Math.round(xs[k] - b * (ys[k] - yc)) + half
      if (bin >= 0 && bin < hist.length) hist[bin]++
    }
    let s = 0
    for (let i = 0; i < hist.length; i++) {
      s += hist[i]
      if (i >= span) s -= hist[i - span]
      if (s > best.n) best = { n: s, slope: b, x: i - 2 * half }
    }
  }
  if (best.n < MIN_BAND_PIXELS) return null
  let slope = best.slope
  let x0 = best.x - slope * yc
  let inBand: number[] = []
  for (let pass = 0; pass < 3; pass++) {
    inBand = []
    let sy = 0
    let sx = 0
    let syy = 0
    let sxy = 0
    for (let k = 0; k < xs.length; k++) {
      if (Math.abs(xs[k] - (x0 + slope * ys[k])) > half) continue
      inBand.push(ys[k])
      sy += ys[k]
      sx += xs[k]
      syy += ys[k] * ys[k]
      sxy += xs[k] * ys[k]
    }
    const n = inBand.length
    const den = n * syy - sy * sy
    if (n < MIN_BAND_PIXELS || den === 0) return null
    slope = (n * sxy - sx * sy) / den
    x0 = (sx - slope * sy) / n
  }
  inBand.sort((a, b) => a - b)
  return {
    axis: { x0, slope },
    yMin: inBand[Math.floor(0.1 * (inBand.length - 1))],
    yMax: inBand[Math.ceil(0.9 * (inBand.length - 1))],
    count: inBand.length,
  }
}

/** Running sums for O(1) means over rows a..b of a per-row profile. */
function prefixSums(v: Float64Array): Float64Array {
  const s = new Float64Array(v.length + 1)
  for (let i = 0; i < v.length; i++) s[i + 1] = s[i] + v[i]
  return s
}

const meanOver = (s: Float64Array, a: number, b: number): number => {
  const i = Math.max(0, Math.round(a))
  const j = Math.min(s.length - 1, Math.round(b) + 1)
  return j > i ? (s[j] - s[i]) / (j - i) : NaN
}

/** Along the strip: pads are this share of the pitch either way of their center, gaps this share of theirs. */
const PAD_HALF = 0.28
const GAP_HALF = 0.1
/** A gap must be this much brighter than the pads either side of it to count as found. */
const GAP_BRIGHTER = 1.02
/** At a gap, the plastic must be this much brighter than the paper to find the strip's edges. */
const PLASTIC_OVER_PAPER = 1.06

/**
 * The strip's width as a share of the photo's width (1.5–1.8 % in both sessions' photos), as a
 * first guess, and the range of pad pitches looked for: strips from ~0.7 % to ~4.5 % of the width.
 */
const STRIP_SHARE = 0.017
const PITCH_SHARE: [number, number] = [0.01, 0.07]
/** Pitch over strip width on paper (1.45–1.55 in the second session), for the first width guess. */
const PITCH_PER_WIDTH_PAPER = 1.5

interface PaperPlacement {
  axis: StripAxis
  width: number
  pitch: number
  /** Pad 1's and pad 16's centers, y. */
  c1: number
  c16: number
  fit: number
  end: number
}

/**
 * Place the 16 pads along a strip lying on paper, at full resolution, starting from the band of
 * pad pixels (`start`, with its pads between rows yLo and yHi). Returns null if no evenly spaced
 * bright gaps are found along it.
 */
function placeOnPaper(read: (r: Rect) => PixelRegion, photoW: number, photoH: number, start: StripAxis, yLo: number, yHi: number): PaperPlacement | null {
  const reach = 0.12 * photoW
  const xa = axisX(start, 0)
  const xb = axisX(start, photoH)
  const region = read({
    x0: Math.max(0, Math.floor(Math.min(xa, xb) - reach)),
    y0: 0,
    x1: Math.min(photoW, Math.ceil(Math.max(xa, xb) + reach)),
    y1: photoH,
  })
  const RW = region.width
  const RH = region.height
  const lum = new Float32Array(RW * RH)
  for (let i = 0, j = 0; i < lum.length; i++, j += 4) {
    lum[i] = 0.2126 * LIN[region.data[j]] + 0.7152 * LIN[region.data[j + 1]] + 0.0722 * LIN[region.data[j + 2]]
  }
  const Yat = (x: number, row: number): number => {
    const xi = Math.round(x - region.x0 - 0.5)
    return xi < 0 || xi >= RW || row < 0 || row >= RH ? NaN : lum[row * RW + xi]
  }
  const medianFinite = (v: number[]) => {
    const f = v.filter(Number.isFinite)
    return f.length ? median(f) : NaN
  }
  // Rows of the region where the band's pads are.
  const lo = yLo - region.y0
  const hi = yHi - region.y0

  let axis = start
  let width = STRIP_SHARE * photoW
  let pitchRange: [number, number] = [PITCH_SHARE[0] * photoW, PITCH_SHARE[1] * photoW]
  let measured = false
  let out: PaperPlacement | null = null
  for (let iter = 0; iter < 5; iter++) {
    // Along the line: per row, the median luminance and mean linear color over ±0.2 widths.
    const pY = new Float64Array(RH)
    const pC = [new Float64Array(RH), new Float64Array(RH), new Float64Array(RH)]
    for (let r = 0; r < RH; r++) {
      const xc = axisX(axis, region.y0 + r + 0.5)
      const vals: number[] = []
      const sum = [0, 0, 0]
      let n = 0
      for (let x = Math.round(xc - 0.2 * width); x <= Math.round(xc + 0.2 * width); x++) {
        const xi = x - region.x0
        if (xi < 0 || xi >= RW) continue
        const i = r * RW + xi
        vals.push(lum[i])
        for (let c = 0; c < 3; c++) sum[c] += LIN[region.data[4 * i + c]]
        n++
      }
      pY[r] = vals.length ? median(vals) : 0
      for (let c = 0; c < 3; c++) pC[c][r] = n ? sum[c] / n : 0
    }
    const sY = prefixSums(pY)
    const sC = pC.map(prefixSums)

    // Evenly spaced bright gaps: the pitch and phase that make the gaps brightest against the pads.
    let best = { score: -Infinity, pitch: 0, phase: 0 }
    for (let p = pitchRange[0]; p <= pitchRange[1]; p += 0.25) {
      for (let phase = 0; phase < p; phase += 0.5) {
        let score = 0
        let n = 0
        for (let c = phase + Math.ceil((lo - p - phase) / p) * p; c <= hi + p; c += p) {
          const pad = meanOver(sY, c - PAD_HALF * p, c + PAD_HALF * p)
          const gap = meanOver(sY, c + (0.5 - GAP_HALF) * p, c + (0.5 + GAP_HALF) * p)
          if (!Number.isFinite(pad) || !Number.isFinite(gap)) continue
          score += gap - pad
          n++
        }
        if (n >= 4 && score / n > best.score) best = { score: score / n, pitch: p, phase }
      }
    }
    if (!(best.score > 0)) return null
    let pitch = best.pitch
    if (!measured) width = pitch / PITCH_PER_WIDTH_PAPER

    // Of all the lattice positions, the 16 in a row that stand out most from the plastic around them.
    // A pad has brighter plastic both above and below it; the strip's ends (plastic against paper
    // or a darker floor) don't, so they don't count.
    const first = best.phase - Math.floor(best.phase / pitch) * pitch
    const centers: number[] = []
    for (let c = first; c <= RH - 1; c += pitch) centers.push(c)
    const contrast = centers.map((c) => {
      const padY = meanOver(sY, c - PAD_HALF * pitch, c + PAD_HALF * pitch)
      const aboveY = meanOver(sY, c - (0.5 + GAP_HALF) * pitch, c - (0.5 - GAP_HALF) * pitch)
      const belowY = meanOver(sY, c + (0.5 - GAP_HALF) * pitch, c + (0.5 + GAP_HALF) * pitch)
      if (!(aboveY >= padY && belowY >= padY)) return 0
      let d = 0
      for (let k = 0; k < 3; k++) {
        const pad = meanOver(sC[k], c - PAD_HALF * pitch, c + PAD_HALF * pitch)
        const above = meanOver(sC[k], c - (0.5 + GAP_HALF) * pitch, c - (0.5 - GAP_HALF) * pitch)
        const below = meanOver(sC[k], c + (0.5 - GAP_HALF) * pitch, c + (0.5 + GAP_HALF) * pitch)
        const plastic = (above + below) / 2
        if (Number.isFinite(pad) && Number.isFinite(plastic)) d = Math.max(d, Math.abs(Math.log((pad + LOG_EPS) / (plastic + LOG_EPS))))
      }
      return d
    })
    // The 16 must take in the middle of the band, where most of its pads are.
    let s0 = -1
    let bestSum = -Infinity
    for (let s = 0; s + PAD_COUNT <= centers.length; s++) {
      if (centers[s] > lo + 0.5 * pitch || centers[s + PAD_COUNT - 1] < hi - 0.5 * pitch) continue
      let t = 0
      for (let k = s; k < s + PAD_COUNT; k++) t += contrast[k]
      if (t > bestSum) {
        bestSum = t
        s0 = s
      }
    }
    if (s0 < 0) return null
    let pads = centers.slice(s0, s0 + PAD_COUNT)

    // Each gap on its own, as the middle of its bright run; a straight fit through them gives the
    // pitch and the pads more exactly than the lattice did (and splits the difference on a bent strip).
    const sm = (r: number) => (pY[Math.max(0, r - 1)] + pY[r] + pY[Math.min(RH - 1, r + 1)]) / 3
    const gaps: { k: number; y: number }[] = []
    for (let k = 0; k < PAD_COUNT - 1; k++) {
      const g = Math.round(pads[k] + 0.5 * pitch)
      const a = Math.max(0, Math.round(g - 0.35 * pitch))
      const b = Math.min(RH - 1, Math.round(g + 0.35 * pitch))
      if (b - a < 4) continue
      let max = -Infinity
      let min = Infinity
      let at = a
      for (let r = a; r <= b; r++) {
        const v = sm(r)
        if (v > max) {
          max = v
          at = r
        }
        if (v < min) min = v
      }
      if (!(max > GAP_BRIGHTER * min)) continue
      const thr = (max + min) / 2
      let i = sm(g) >= thr ? g : at
      let j = i
      while (i > a && sm(i - 1) >= thr) i--
      while (j < b && sm(j + 1) >= thr) j++
      gaps.push({ k, y: (i + j) / 2 })
    }
    const fitGaps = (gs: { k: number; y: number }[]) => {
      const n = gs.length
      const mk = gs.reduce((t, q) => t + q.k, 0) / n
      const my = gs.reduce((t, q) => t + q.y, 0) / n
      const skk = gs.reduce((t, q) => t + (q.k - mk) ** 2, 0)
      const b = gs.reduce((t, q) => t + (q.k - mk) * (q.y - my), 0) / skk
      return { a: my - b * mk, b }
    }
    if (gaps.length >= 6) {
      let f = fitGaps(gaps)
      const kept = gaps.filter((q) => Math.abs(q.y - (f.a + f.b * q.k)) <= 0.12 * f.b)
      if (kept.length >= 6) f = fitGaps(kept)
      // Gap k sits half a pitch below pad k.
      if (f.b > 0.9 * pitch && f.b < 1.1 * pitch) {
        pitch = f.b
        pads = Array.from({ length: PAD_COUNT }, (_, k) => f.a + f.b * (k - 0.5))
      }
    }
    pitchRange = [0.97 * pitch, 1.03 * pitch]

    // Gaps found: brighter than the pads either side.
    let found = 0
    for (let k = 0; k < PAD_COUNT - 1; k++) {
      const gap = meanOver(sY, pads[k] + (0.5 - GAP_HALF) * pitch, pads[k] + (0.5 + GAP_HALF) * pitch)
      const a = meanOver(sY, pads[k] - PAD_HALF * pitch, pads[k] + PAD_HALF * pitch)
      const b = meanOver(sY, pads[k + 1] - PAD_HALF * pitch, pads[k + 1] + PAD_HALF * pitch)
      if (gap > GAP_BRIGHTER * Math.max(a, b)) found++
    }

    // Re-center the line on the plastic at each gap: the bright run across the strip, against the paper.
    const pts: { y: number; x: number; w: number }[] = []
    for (let k = 0; k < PAD_COUNT - 1; k++) {
      const gy = pads[k] + 0.5 * pitch
      const half = Math.max(1, Math.round(0.08 * pitch))
      const xc = axisX(axis, region.y0 + gy + 0.5)
      const across: { b: number; v: number }[] = []
      for (let b = -Math.round(2.2 * width); b <= Math.round(2.2 * width); b++) {
        const vals: number[] = []
        for (let r = Math.round(gy) - half; r <= Math.round(gy) + half; r++) vals.push(Yat(axisX(axis, region.y0 + r + 0.5) + b, r))
        across.push({ b, v: medianFinite(vals) })
      }
      const plastic = medianFinite(across.filter((q) => Math.abs(q.b) <= 0.25 * width).map((q) => q.v))
      const paper = medianFinite(across.filter((q) => Math.abs(q.b) >= 1.3 * width).map((q) => q.v))
      if (!(plastic >= PLASTIC_OVER_PAPER * paper)) continue
      const thr = (plastic + paper) / 2
      // Runs above the threshold; keep the one nearest the line.
      let run: [number, number] | null = null
      let i = 0
      while (i < across.length) {
        if (!(across[i].v >= thr)) {
          i++
          continue
        }
        let j = i
        while (j + 1 < across.length && across[j + 1].v >= thr) j++
        const mid = (across[i].b + across[j].b) / 2
        if (!run || Math.abs(mid) < Math.abs((run[0] + run[1]) / 2)) run = [across[i].b, across[j].b]
        i = j + 1
      }
      if (!run) continue
      const w = run[1] - run[0] + 1
      if (w < 0.6 * width || w > 1.4 * width || Math.abs((run[0] + run[1]) / 2) > 0.6 * width) continue
      pts.push({ y: region.y0 + gy + 0.5, x: xc + (run[0] + run[1]) / 2, w })
    }
    let moved = 0
    if (pts.length >= 4) {
      const n = pts.length
      const my = pts.reduce((t, q) => t + q.y, 0) / n
      const mx = pts.reduce((t, q) => t + q.x, 0) / n
      const syy = pts.reduce((t, q) => t + (q.y - my) ** 2, 0)
      const sxy = pts.reduce((t, q) => t + (q.y - my) * (q.x - mx), 0)
      if (syy > 0) {
        const next = { x0: mx - (sxy / syy) * my, slope: sxy / syy }
        const yTop = region.y0 + pads[0]
        const yBot = region.y0 + pads[PAD_COUNT - 1]
        moved = Math.max(Math.abs(axisX(next, yTop) - axisX(axis, yTop)), Math.abs(axisX(next, yBot) - axisX(axis, yBot)))
        axis = next
      }
      width = median(pts.map((q) => q.w))
      measured = true
    }

    // The strip's lower end: the plastic handle below pad 16 is brighter than what lies beside it.
    let end = pads[PAD_COUNT - 1] + 0.5 * width
    for (let r = Math.round(end); r < RH; r++) {
      const xc = axisX(axis, region.y0 + r + 0.5)
      const side = (Yat(xc - 1.5 * width, r) + Yat(xc + 1.5 * width, r)) / 2
      if (!(pY[r] >= 1.03 * side)) break
      end = r + 1
    }

    const prev = out
    out = {
      axis,
      width,
      pitch,
      c1: region.y0 + pads[0] + 0.5,
      c16: region.y0 + pads[PAD_COUNT - 1] + 0.5,
      fit: found / (PAD_COUNT - 1),
      end: region.y0 + end,
    }
    if (prev && moved < 0.5 && Math.abs(prev.c1 - out.c1) < 0.5 && Math.abs(prev.pitch - out.pitch) < 0.3) break
  }
  return out
}

/**
 * Fewer gaps than this share found along the line means it isn't a strip: on the first session's
 * photos (holder, no paper) the stray lines this setup finds score 0.27–0.47.
 */
const MIN_PAPER_FIT = 0.5

/** Find a strip lying on white paper and place its 16 pads (see the header). Null if none is found. */
export function detectOnPaper(small: RGBAImage, scale: number, photoW: number, photoH: number, read: (r: Rect) => PixelRegion, Ys = luma(small)): Detection | null {
  const band = padBand(padMask(small, Ys), small.width, small.height)
  if (!band) return null
  const toPhoto = (a: StripAxis): StripAxis => ({ x0: (a.x0 + 0.5) * scale - 0.5 * a.slope * scale, slope: a.slope })
  const placed = placeOnPaper(read, photoW, photoH, toPhoto(band.axis), (band.yMin + 0.5) * scale, (band.yMax + 0.5) * scale)
  if (!placed || placed.fit < MIN_PAPER_FIT) return null
  const { axis, width, pitch, c1, c16 } = placed
  return {
    ladder: { first: { x: axisX(axis, c1), y: c1 }, last: { x: axisX(axis, c16), y: c16 }, size: width },
    axis,
    width,
    pitch,
    fit: placed.fit,
    band: null,
    end: placed.end,
    paper: null,
  }
}

/** A holder detection this good is kept without looking for a strip on paper. */
const HOLDER_TRUSTED_FIT = 0.6

/**
 * Find the strip and place its 16 pads. `small` is a reduced copy of the photo, `scale` the
 * photo's size over the copy's, and `read` returns full-resolution pixels of a rectangle.
 * The holder setup is tried first; if it finds no strip, or one whose pads don't line up with its
 * shadow lines, a strip lying on paper is looked for, and the better fit kept.
 * Returns null when no strip with colored pads is found.
 */
export function detectStrip(small: RGBAImage, scale: number, photoW: number, photoH: number, read: (r: Rect) => PixelRegion): Detection | null {
  const Ys = luma(small)
  const onHolder = detectOnHolder(small, scale, photoW, photoH, read, Ys)
  if (onHolder && onHolder.fit >= HOLDER_TRUSTED_FIT) return onHolder
  const onPaper = detectOnPaper(small, scale, photoW, photoH, read, Ys)
  return onPaper && (!onHolder || onPaper.fit > onHolder.fit) ? onPaper : onHolder
}

/** The holder setup (see the header): a bright strip on a dark holder, its pads counted up from the band. */
function detectOnHolder(small: RGBAImage, scale: number, photoW: number, photoH: number, read: (r: Rect) => PixelRegion, Ys: Float32Array): Detection | null {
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
