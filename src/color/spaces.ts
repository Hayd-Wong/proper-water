/**
 * Color spaces used by Proper Water.
 *
 * Phone photos store each pixel as three 8-bit numbers in either sRGB or Display P3 (iPhones
 * use Display P3). Both spaces share the same transfer function ("gamma") and the same D65
 * white; they differ only in where their red, green and blue primaries sit.
 *
 *   1. Decode each 8-bit value V/255 to linear light (IEC 61966-2-1):
 *        c = V / 12.92                    for V ≤ 0.04045
 *        c = ((V + 0.055) / 1.055)^2.4    otherwise
 *   2. Linear RGB → CIE XYZ with the 3×3 matrix built from the primaries (rgbToXyzMatrix).
 *   3. XYZ → CIELAB relative to a reference white (Xn, Yn, Zn):
 *        L* = 116 f(Y/Yn) − 16
 *        a* = 500 [f(X/Xn) − f(Y/Yn)]
 *        b* = 200 [f(Y/Yn) − f(Z/Zn)]
 *        f(t) = t^(1/3)               for t > (6/29)³
 *        f(t) = t / (3 (6/29)²) + 4/29 otherwise (the linear toe near black)
 *
 * White correction (adaptToWhite) adapts each color to a white reference photographed next to it,
 * with the Bradford chromatic adaptation (von Kries scaling of sharpened cone responses):
 *        XYZ' = B⁻¹ · diag(B·XYZ_D65 / B·XYZ_white) · B · XYZ
 * so the reference becomes D65 at Y = 1 (L* = 100, a* = b* = 0) and the exposure and color cast of
 * the light cancel. It has to happen in linear light, since exposure and cast multiply the light
 * and the gamma-encoded numbers are not proportional to it. Working in XYZ rather than dividing the
 * RGB channels makes the answer the same whether the phone stored sRGB or Display P3 numbers.
 */

import { invert3, mulMatVec, type Mat3, type Vec3 } from '../lib/mat3'

export type { Vec3 } from '../lib/mat3'

/** The two encodings phone photos come in. The names match the canvas `colorSpace` option. */
export type WorkingSpace = 'srgb' | 'display-p3'

export const WORKING_SPACES: readonly WorkingSpace[] = ['srgb', 'display-p3']

type XY = [number, number]
interface Primaries {
  r: XY
  g: XY
  b: XY
}

/** CIE 1931 xy chromaticities of each space's primaries. */
const PRIMARIES: Record<WorkingSpace, Primaries> = {
  srgb: { r: [0.64, 0.33], g: [0.3, 0.6], b: [0.15, 0.06] },
  'display-p3': { r: [0.68, 0.32], g: [0.265, 0.69], b: [0.15, 0.06] },
}

/** D65 white point chromaticity, shared by sRGB and Display P3. */
export const D65_XY: XY = [0.3127, 0.329]

/** Chromaticity (x, y) → XYZ with Y = 1:  X = x/y,  Z = (1 − x − y)/y. */
export function xyToXyz([x, y]: XY): Vec3 {
  return [x / y, 1, (1 - x - y) / y]
}

/** Reference white for CIELAB: D65 with Y = 1, derived from the same chromaticity as the RGB matrices. */
export const D65: Vec3 = xyToXyz(D65_XY)

/**
 * RGB → XYZ matrix from the primaries. Each column is a primary's XYZ (from its xy), scaled so
 * that RGB (1, 1, 1) lands exactly on the white:
 *   P = [XYZ_r  XYZ_g  XYZ_b],   S = P⁻¹ · XYZ_white,   M = P · diag(S)
 */
export function rgbToXyzMatrix(p: Primaries, white: Vec3 = D65): Mat3 {
  const r = xyToXyz(p.r)
  const g = xyToXyz(p.g)
  const b = xyToXyz(p.b)
  const P: Mat3 = [
    [r[0], g[0], b[0]],
    [r[1], g[1], b[1]],
    [r[2], g[2], b[2]],
  ]
  const s = mulMatVec(invert3(P), white)
  return [
    [P[0][0] * s[0], P[0][1] * s[1], P[0][2] * s[2]],
    [P[1][0] * s[0], P[1][1] * s[1], P[1][2] * s[2]],
    [P[2][0] * s[0], P[2][1] * s[1], P[2][2] * s[2]],
  ]
}

export const RGB_TO_XYZ: Record<WorkingSpace, Mat3> = {
  srgb: rgbToXyzMatrix(PRIMARIES.srgb),
  'display-p3': rgbToXyzMatrix(PRIMARIES['display-p3']),
}

const XYZ_TO_SRGB: Mat3 = invert3(RGB_TO_XYZ.srgb)

/** Encoded value in 0–1 → linear light. */
export function decode(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

/** Linear light → encoded value (0–1 for in-gamut colors; sign kept for out-of-gamut ones). */
export function encode(c: number): number {
  const a = Math.abs(c)
  const e = a <= 0.0031308 ? 12.92 * a : 1.055 * a ** (1 / 2.4) - 0.055
  return c < 0 ? -e : e
}

/** Linear light for every 8-bit value, so pixel loops don't call pow(). */
export const LINEAR_8BIT: Float64Array = (() => {
  const t = new Float64Array(256)
  for (let i = 0; i < 256; i++) t[i] = decode(i / 255)
  return t
})()

export function linearToXyz(rgb: Vec3, space: WorkingSpace): Vec3 {
  return mulMatVec(RGB_TO_XYZ[space], rgb)
}

/** Relative luminance Y of a linear RGB color (the middle row of the RGB → XYZ matrix). */
export function luminance(rgb: Vec3, space: WorkingSpace): number {
  const m = RGB_TO_XYZ[space][1]
  return m[0] * rgb[0] + m[1] * rgb[1] + m[2] * rgb[2]
}

const DELTA = 6 / 29
const DELTA3 = DELTA ** 3
const TOE_SLOPE = 1 / (3 * DELTA * DELTA)

function labF(t: number): number {
  return t > DELTA3 ? Math.cbrt(t) : t * TOE_SLOPE + 4 / 29
}

function labFInv(u: number): number {
  return u > DELTA ? u ** 3 : 3 * DELTA * DELTA * (u - 4 / 29)
}

export function xyzToLab([X, Y, Z]: Vec3, white: Vec3 = D65): Vec3 {
  const fx = labF(X / white[0])
  const fy = labF(Y / white[1])
  const fz = labF(Z / white[2])
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

export function labToXyz([L, a, b]: Vec3, white: Vec3 = D65): Vec3 {
  const fy = (L + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200
  return [white[0] * labFInv(fx), white[1] * labFInv(fy), white[2] * labFInv(fz)]
}

/** Linear RGB in `space` → CIELAB (D65). */
export function linearToLab(rgb: Vec3, space: WorkingSpace): Vec3 {
  return xyzToLab(linearToXyz(rgb, space))
}

/** Bradford's sharpened cone responses (Lam 1985), XYZ → LMS. */
export const BRADFORD: Mat3 = [
  [0.8951, 0.2664, -0.1614],
  [-0.7502, 1.7135, 0.0367],
  [0.0389, -0.0685, 1.0296],
]
const BRADFORD_INV = invert3(BRADFORD)

/**
 * Bradford chromatic adaptation: the color `xyz`, seen in a scene whose white reference measured
 * `whiteXyz`, as it would look with that reference at `target` (D65 at Y = 1 by default).
 *   XYZ' = B⁻¹ · diag(B·target / B·white) · B · XYZ
 */
export function adaptToWhite(xyz: Vec3, whiteXyz: Vec3, target: Vec3 = D65): Vec3 {
  const lms = mulMatVec(BRADFORD, xyz)
  const w = mulMatVec(BRADFORD, whiteXyz)
  const t = mulMatVec(BRADFORD, target)
  return mulMatVec(BRADFORD_INV, [(lms[0] * t[0]) / w[0], (lms[1] * t[1]) / w[1], (lms[2] * t[2]) / w[2]])
}

/** CIELAB of a linear color relative to a white reference photographed with it (both in `space`). */
export function labRelativeToWhite(rgb: Vec3, white: Vec3, space: WorkingSpace): Vec3 {
  return xyzToLab(adaptToWhite(linearToXyz(rgb, space), linearToXyz(white, space)))
}

/** CIELAB → 8-bit sRGB for drawing a swatch, clamped into the sRGB gamut. */
export function labToSrgb8(lab: Vec3): { rgb: Vec3; inGamut: boolean } {
  const lin = mulMatVec(XYZ_TO_SRGB, labToXyz(lab))
  let inGamut = true
  const rgb = lin.map((c) => {
    const e = encode(c)
    if (e < -0.002 || e > 1.002) inGamut = false
    return Math.round(Math.min(1, Math.max(0, e)) * 255)
  }) as Vec3
  return { rgb, inGamut }
}

/** CSS color for a CIELAB value (sRGB, clamped). */
export function labToCss(lab: Vec3): string {
  const { rgb } = labToSrgb8(lab)
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
}
