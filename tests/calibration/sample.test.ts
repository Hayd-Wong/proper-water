/** The block sampler: trimmed mean, local white, and the warnings, on synthetic photos. */
import { describe, expect, it } from 'vitest'
import { deltaE76 } from '../../src/color/deltaE'
import { linearToLab, type Vec3 } from '../../src/color/spaces'
import {
  blockWarnings,
  measureBlock,
  pixelOffsets,
  readBounds,
  sampleRect,
  WHITE_BAND_MAX_SPREAD,
  whiteBands,
  whiteIsLabel,
  whiteSaturation,
  whiteStats,
  type PixelRegion,
} from '../../src/calibration/sample'
import { RGB_TO_XYZ, labToXyz } from '../../src/color/spaces'
import { invert3, mulMatVec } from '../../src/lib/mat3'
import { scene } from '../helpers'

const ORANGE: Vec3 = [0.55, 0.25, 0.06]
const truth = linearToLab(ORANGE, 'srgb')

describe('pixel selection', () => {
  it('takes the pixels whose centers fall inside the rectangle', () => {
    const region: PixelRegion = { data: new Uint8ClampedArray(10 * 10 * 4), width: 10, height: 10, x0: 50, y0: 20, space: 'srgb' }
    // photo x 52–54, y 23–25 → local px 2–3, py 3–4
    const offs = pixelOffsets(region, { x0: 52, y0: 23, x1: 54, y1: 25 })
    expect(offs).toEqual([(3 * 10 + 2) * 4, (3 * 10 + 3) * 4, (4 * 10 + 2) * 4, (4 * 10 + 3) * 4])
    // clamps to the region
    expect(pixelOffsets(region, { x0: 0, y0: 0, x1: 1000, y1: 1000 })).toHaveLength(100)
  })

  it('samples the middle half of the block and narrows it by cos θ', () => {
    const g = { cx: 100, cy: 100, size: 40, cosTheta: 1 }
    expect(sampleRect(g)).toEqual({ x0: 90, y0: 90, x1: 110, y1: 110 })
    const tilted = sampleRect({ ...g, cosTheta: 0.5 })
    expect(tilted.x1 - tilted.x0).toBe(10)
    expect(tilted.y1 - tilted.y0).toBe(20)
    const [above, below] = whiteBands(g)
    expect([above.y0, above.y1, below.y0, below.y1]).toEqual([62, 76, 124, 138])
    const b = readBounds(g)
    expect(b.y0).toBeLessThanOrEqual(above.y0)
    expect(b.y1).toBeGreaterThanOrEqual(below.y1)
  })
})

describe('measureBlock', () => {
  it('recovers the block color relative to the label white', () => {
    const { region, g } = scene({ B: 40, block: ORANGE, light: [0.8, 0.82, 0.86] })
    const m = measureBlock(region, g)
    expect(deltaE76(m.lab, truth)).toBeLessThan(0.6)
    expect(m.patch.pixels).toBe(400)
    expect(m.patch.spread).toBeLessThan(0.5)
    expect(blockWarnings(m, 0)).toEqual([])
  })

  it('cancels exposure, and the color casts seen on the bottle (the point of the white reference)', () => {
    const measure = (light: Vec3) => {
      const { region, g } = scene({ B: 40, block: ORANGE, light })
      return measureBlock(region, g)
    }
    const lightFromLab = (lab: Vec3) => mulMatVec(invert3(RGB_TO_XYZ.srgb), labToXyz(lab))
    // Exposure alone cancels (up to 8-bit rounding).
    const bright = measure([0.85, 0.85, 0.85])
    const dim = measure([0.25, 0.25, 0.25])
    for (const m of [bright, dim]) expect(deltaE76(m.lab, truth)).toBeLessThan(0.6)
    // The label white as shot near the top and the bottom of the first bottle photo (C* ≈ 4, but
    // ±10 % per linear channel). The scene applies the cast per sRGB channel while the correction is
    // a Bradford adaptation; for this saturated orange the two models differ by about 1.6 ΔE76.
    // (Chart and strip photos are corrected the same way, so most of that cancels between them.)
    const top = measure(lightFromLab([67.1, -2.6, -3.0]))
    const bottom = measure(lightFromLab([42.7, 2, 3.4]))
    for (const m of [top, bottom]) expect(deltaE76(m.lab, truth)).toBeLessThan(2)
    // Much stronger casts (3× the bottle's) are still mostly removed: at least 70 % of the error goes.
    for (const light of [
      [0.3, 0.33, 0.4],
      [0.7, 0.55, 0.4],
    ] as Vec3[]) {
      const m = measure(light)
      expect(deltaE76(m.lab, truth)).toBeLessThan(0.3 * deltaE76(m.patch.labRaw, truth))
    }
    // ...while the uncorrected colors are far apart
    expect(deltaE76(bright.patch.labRaw, bottom.patch.labRaw)).toBeGreaterThan(20)
  })

  it('ignores printed text in the block (e.g. "Soft" on the hardness blocks)', () => {
    const { region, g } = scene({ B: 40, block: ORANGE, light: [0.8, 0.82, 0.86], textInBlock: 0.15 })
    const m = measureBlock(region, g)
    expect(deltaE76(m.lab, truth)).toBeLessThan(1.0)
    expect(m.patch.kept).toBe(300)
    expect(blockWarnings(m, 5)).not.toContain('uneven')
  })

  it('ignores value labels printed in the white above and below', () => {
    const clean = scene({ B: 40, block: ORANGE, light: [0.6, 0.62, 0.7] })
    const texty = scene({ B: 40, block: ORANGE, light: [0.6, 0.62, 0.7], textInBands: 0.3 })
    const a = measureBlock(clean.region, clean.g)
    const b = measureBlock(texty.region, texty.g)
    a.white.linear.forEach((v, i) => expect(b.white.linear[i] / v).toBeCloseTo(1, 2))
    expect(deltaE76(a.lab, b.lab)).toBeLessThan(0.5)
  })

  it('still works on a foreshortened block near the edge of the bottle', () => {
    const { region, g } = scene({ B: 40, block: ORANGE, light: [0.8, 0.82, 0.86], cosTheta: 0.6 })
    const m = measureBlock(region, g)
    expect(deltaE76(m.lab, truth)).toBeLessThan(0.8)
    expect(m.patch.pixels).toBe(240)
  })
})

describe('warnings', () => {
  it('flags a block past 30° and a photo without edges', () => {
    const { region, g } = scene({ B: 30, block: ORANGE, light: [0.8, 0.8, 0.8] })
    const m = measureBlock(region, g)
    expect(blockWarnings(m, 35)).toContain('edge')
    expect(blockWarnings(m, -35)).toContain('edge')
    expect(blockWarnings(m, 29)).not.toContain('edge')
    expect(blockWarnings(m, null)).toContain('no-edges')
  })

  it('flags clipped pixels', () => {
    // A saturated yellow pad photographed too bright: red at 255, blue at 0
    const { region, g } = scene({ B: 30, block: [1.3, 0.8, 0], light: [0.9, 0.9, 0.9] })
    const m = measureBlock(region, g)
    expect(m.patch.clipped).toBeGreaterThan(0.9)
    expect(blockWarnings(m, 0)).toContain('clipped')
  })

  it('flags an uneven block', () => {
    const { region, g } = scene({ B: 30, block: ORANGE, light: [0.8, 0.8, 0.8], textInBlock: 0.45 })
    expect(blockWarnings(measureBlock(region, g), 0)).toContain('uneven')
  })

  it('flags a white reference darker than the block', () => {
    const { region, g } = scene({ B: 30, block: [1, 1, 1], light: [0.8, 0.8, 0.8], textInBands: 0.9 })
    const w = blockWarnings(measureBlock(region, g), 0)
    expect(w.includes('white-dark') || w.includes('white-uneven')).toBe(true)
  })

  it('accepts the white label under neutral, dim-bluish and warm light', () => {
    const lights: Vec3[] = [
      [0.85, 0.85, 0.85],
      [0.3, 0.33, 0.4],
      [0.7, 0.55, 0.4],
    ]
    for (const light of lights) {
      const { region, g } = scene({ B: 40, block: ORANGE, light })
      expect(whiteIsLabel(measureBlock(region, g))).toBe(true)
    }
  })

  it('rejects a click on the cardboard around the bottle', () => {
    // Cardboard measured in the first bottle photo: floor L* 79 a* 7 b* 25, back wall L* 41 a* 6 b* 19.
    for (const lab of [
      [79.4, 6.8, 25],
      [41.4, 6.4, 18.5],
    ] as Vec3[]) {
      const light = mulMatVec(invert3(RGB_TO_XYZ.srgb), labToXyz(lab))
      const { region, g } = scene({ B: 40, block: [1, 1, 1], neighbour: [1, 1, 1], light })
      const m = measureBlock(region, g)
      expect(whiteSaturation(m)).toBeGreaterThan(0.25)
      expect(whiteIsLabel(m)).toBe(false)
    }
  })

  it('notes a P3 photo read as sRGB', () => {
    const { region, g } = scene({ B: 30, block: ORANGE, light: [0.8, 0.8, 0.8] })
    expect(blockWarnings(measureBlock(region, g), 0, { spaceFallback: true })).toContain('gamut-fallback')
  })
})


describe('white bands', () => {
  const light: Vec3 = [0.8, 0.8, 0.8]

  it('uses both bands when they agree, and pixel noise alone is not "uneven"', () => {
    const { region, g } = scene({ B: 60, block: ORANGE, light, noise: 12 })
    const m = measureBlock(region, g)
    expect(m.white.from).toBe('both')
    expect(m.white.spread).toBeLessThan(1.5)
    expect(blockWarnings(m, 0)).not.toContain('white-uneven')
    expect(deltaE76(m.lab, truth)).toBeLessThan(1)
  })

  it('leaves out a band with something dark in it, like the blue band under the last row', () => {
    const { region, g } = scene({ B: 40, block: ORANGE, light, below: [0.05, 0.1, 0.35] })
    const m = measureBlock(region, g)
    expect(m.white.from).toBe('above')
    expect(deltaE76(m.lab, truth)).toBeLessThan(0.6)
  })

  it('ignores a darker tint over most of a band (it is not the paper)', () => {
    const { region, g } = scene({ B: 40, block: ORANGE, light, tintBelow: { refl: [1, 0.85, 0.65], cover: 0.7 } })
    expect(deltaE76(measureBlock(region, g).lab, truth)).toBeLessThan(0.6)
  })

  it('leaves out a band that is as bright as the other but much more uneven', () => {
    // A yellow tint exactly as bright as the paper over half the lower band: the brightness
    // window can't separate it, so only the unevenness gives it away.
    const { region, g } = scene({ B: 40, block: ORANGE, light, tintBelow: { refl: [1.15, 0.97, 0.75], cover: 0.5 } })
    const [, b] = whiteBands(g)
    expect(whiteStats(region, [b]).spread).toBeGreaterThan(WHITE_BAND_MAX_SPREAD)
    const m = measureBlock(region, g)
    expect(m.white.from).toBe('above')
    expect(deltaE76(m.lab, truth)).toBeLessThan(0.6)
  })
})
