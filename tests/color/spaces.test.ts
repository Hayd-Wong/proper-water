/** sRGB / Display P3 → XYZ → CIELAB, checked against published matrices and known values. */
import { describe, expect, it } from 'vitest'
import {
  BRADFORD,
  D65,
  LINEAR_8BIT,
  RGB_TO_XYZ,
  adaptToWhite,
  decode,
  encode,
  labRelativeToWhite,
  labToSrgb8,
  labToXyz,
  linearToLab,
  linearToXyz,
  luminance,
  xyzToLab,
  type Vec3,
} from '../../src/color/spaces'
import { invert3, mulMatVec } from '../../src/lib/mat3'

const close = (a: number[], b: number[], tol: number) => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(tol))

describe('RGB → XYZ matrices derived from the primaries', () => {
  // CSS Color Module Level 4, sample code: lin_sRGB_to_XYZ and lin_P3_to_XYZ (exact rationals).
  it('match the CSS Color 4 sRGB matrix', () => {
    const css = [
      [506752 / 1228815, 87881 / 245763, 12673 / 70218],
      [87098 / 409605, 175762 / 245763, 12673 / 175545],
      [7918 / 409605, 87881 / 737289, 1001167 / 1053270],
    ]
    RGB_TO_XYZ.srgb.forEach((row, i) => close(row, css[i], 1e-12))
  })

  it('match the CSS Color 4 Display P3 matrix', () => {
    const css = [
      [608311 / 1250200, 189793 / 714400, 198249 / 1000160],
      [35783 / 156275, 247089 / 357200, 198249 / 2500400],
      [0, 32229 / 714400, 5220557 / 5000800],
    ]
    RGB_TO_XYZ['display-p3'].forEach((row, i) => close(row, css[i], 1e-12))
  })

  it('send RGB white to the D65 white in both spaces', () => {
    close(mulMatVec(RGB_TO_XYZ.srgb, [1, 1, 1]), D65, 1e-12)
    close(mulMatVec(RGB_TO_XYZ['display-p3'], [1, 1, 1]), D65, 1e-12)
  })
})

describe('transfer function', () => {
  it('decodes and encodes as inverses', () => {
    for (const v of [0, 0.01, 0.05, 0.2, 0.5, 0.8, 1]) expect(encode(decode(v))).toBeCloseTo(v, 12)
    // The standard's two breakpoints (0.04045 encoded, 0.0031308 linear) don't quite meet, so right
    // at the knee the round trip is off by about 3e-8. That's in the spec, far below one 8-bit step.
    expect(Math.abs(encode(decode(0.04045)) - 0.04045)).toBeLessThan(1e-7)
  })

  it('has an 8-bit lookup table that agrees with decode()', () => {
    expect(LINEAR_8BIT[0]).toBe(0)
    expect(LINEAR_8BIT[255]).toBeCloseTo(1, 12)
    expect(LINEAR_8BIT[128]).toBeCloseTo(decode(128 / 255), 15)
    // sRGB 128 is about 21.6 % of white in linear light
    expect(LINEAR_8BIT[128]).toBeCloseTo(0.21586, 5)
  })
})

describe('CIELAB', () => {
  it('puts white at L* 100, a* b* 0', () => {
    close(linearToLab([1, 1, 1], 'srgb'), [100, 0, 0], 1e-9)
    close(linearToLab([1, 1, 1], 'display-p3'), [100, 0, 0], 1e-9)
  })

  it('gives L* 53.585 for sRGB mid-gray 128', () => {
    const g = LINEAR_8BIT[128]
    close(linearToLab([g, g, g], 'srgb'), [53.585, 0, 0], 2e-3)
  })

  it('matches the textbook Lab of sRGB red, green and blue', () => {
    // Widely tabulated values (D65); they use Xn = 0.95047, Zn = 1.08883, a hair off our xy-derived white.
    close(linearToLab([1, 0, 0], 'srgb'), [53.2408, 80.0925, 67.2032], 0.02)
    close(linearToLab([0, 1, 0], 'srgb'), [87.7347, -86.1827, 83.1793], 0.03)
    close(linearToLab([0, 0, 1], 'srgb'), [32.297, 79.1875, -107.8602], 0.05)
  })

  it('round-trips through XYZ, including the dark toe', () => {
    for (const xyz of [[0.5, 0.4, 0.3], [0.001, 0.0008, 0.002], [0.9, 1.0, 1.05]] as Vec3[]) {
      close(labToXyz(xyzToLab(xyz)), xyz, 1e-12)
    }
  })

  it('gives the same Lab for one color whether it is stored as sRGB or Display P3', () => {
    const srgb: Vec3 = [0.5, 0.3, 0.2]
    const xyz = mulMatVec(RGB_TO_XYZ.srgb, srgb)
    const p3 = mulMatVec(invert3(RGB_TO_XYZ['display-p3']), xyz)
    close(linearToLab(p3, 'display-p3'), linearToLab(srgb, 'srgb'), 1e-9)
  })

  it('draws an in-gamut Lab back to the sRGB it came from', () => {
    const lab = linearToLab([LINEAR_8BIT[200], LINEAR_8BIT[120], LINEAR_8BIT[40]], 'srgb')
    const { rgb, inGamut } = labToSrgb8(lab)
    expect(rgb).toEqual([200, 120, 40])
    expect(inGamut).toBe(true)
    expect(labToSrgb8([50, 0, -150]).inGamut).toBe(false)
  })
})

describe('white correction (Bradford adaptation)', () => {
  it('reproduces the published Bradford matrix from illuminant A to D65', () => {
    // Bruce Lindbloom, "Chromatic Adaptation", Bradford A → D65, with his white points.
    const A: Vec3 = [1.0985, 1, 0.35585]
    const D65L: Vec3 = [0.95047, 1, 1.08883]
    const ref = [
      [0.8446965, -0.1179225, 0.3948108],
      [-0.1366303, 1.1041226, 0.1291718],
      [0.0798489, -0.1348999, 3.1924009],
    ]
    for (let col = 0; col < 3; col++) {
      const unit: Vec3 = [0, 0, 0]
      unit[col] = 1
      close(adaptToWhite(unit, A, D65L), ref.map((row) => row[col]), 1e-6)
    }
  })

  it('maps the white reference to Lab white and cancels exposure', () => {
    const reflectance: Vec3 = [0.5, 0.3, 0.2]
    const truth = linearToLab(reflectance, 'srgb')
    for (const k of [1, 0.4, 0.08]) {
      const white: Vec3 = [k, k, k]
      close(labRelativeToWhite(white, white, 'srgb'), [100, 0, 0], 1e-9)
      close(labRelativeToWhite([reflectance[0] * k, reflectance[1] * k, reflectance[2] * k], white, 'srgb'), truth, 1e-9)
    }
    close(labRelativeToWhite([0.9, 0.7, 0.5], [0.9, 0.7, 0.5], 'display-p3'), [100, 0, 0], 1e-9)
  })

  it('cancels a colored light (modeled in cone space)', () => {
    const surface = linearToXyz([0.55, 0.25, 0.06], 'srgb')
    const lightLms: Vec3 = [1.15, 0.95, 0.6] // warm
    const B = BRADFORD
    const Bi = invert3(B)
    const lit = (xyz: Vec3): Vec3 => {
      const lms = mulMatVec(B, xyz)
      return mulMatVec(Bi, [lms[0] * lightLms[0], lms[1] * lightLms[1], lms[2] * lightLms[2]])
    }
    close(xyzToLab(adaptToWhite(lit(surface), lit(D65))), xyzToLab(surface), 1e-9)
  })

  it('gives the same answer whether the photo stored sRGB or Display P3 numbers', () => {
    const toLinear = (xyz: Vec3, space: 'srgb' | 'display-p3') => mulMatVec(invert3(RGB_TO_XYZ[space]), xyz)
    const white: Vec3 = [0.62, 0.6, 0.5] // a warm-tinted label, as XYZ
    for (const color of [
      [0.3, 0.2, 0.05],
      [0.1, 0.12, 0.35],
      [0.45, 0.47, 0.3],
    ] as Vec3[]) {
      const viaSrgb = labRelativeToWhite(toLinear(color, 'srgb'), toLinear(white, 'srgb'), 'srgb')
      const viaP3 = labRelativeToWhite(toLinear(color, 'display-p3'), toLinear(white, 'display-p3'), 'display-p3')
      close(viaSrgb, viaP3, 1e-9)
    }
  })

  it('computes luminance from the middle matrix row', () => {
    expect(luminance([1, 1, 1], 'srgb')).toBeCloseTo(1, 12)
    expect(luminance([1, 0, 0], 'srgb')).toBeCloseTo(0.212639, 6)
  })
})
