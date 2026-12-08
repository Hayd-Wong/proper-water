import { describe, expect, it } from 'vitest'
import { deltaE76 } from '../../src/color/deltaE'
import { linearToLab } from '../../src/color/spaces'
import { PAD_COUNT, detectStrip, fitLattice } from '../../src/strips/detect'
import { measurePads, padFrame } from '../../src/strips/pads'
import { DEFAULT_PADS, shrink, stripScene, type StripScene, type StripSceneOptions } from './stripScene'

function detect(scene: StripScene, k = 2) {
  const small = shrink(scene.image, k)
  return detectStrip(small, k, scene.image.width, scene.image.height, (r) => scene.region(r))
}

function padError(scene: StripScene, ladder: { first: { x: number; y: number }; last: { x: number; y: number } }): number {
  let worst = 0
  for (let k = 0; k < PAD_COUNT; k++) {
    const f = k / (PAD_COUNT - 1)
    const x = ladder.first.x + f * (ladder.last.x - ladder.first.x)
    const y = ladder.first.y + f * (ladder.last.y - ladder.first.y)
    worst = Math.max(worst, Math.hypot(x - scene.centers[k].x, y - scene.centers[k].y))
  }
  return worst
}

describe('fitLattice', () => {
  it('finds the spacing and phase of evenly spaced lines despite missing, extra and wobbly ones', () => {
    const truth = (n: number) => 100 + n * 43.2
    const dips = [0, 1, 2, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14].map((n, i) => truth(n) + (i % 3) - 1)
    dips.push(250, 470) // stray lines
    const { pitch, phase } = fitLattice(dips.sort((a, b) => a - b), 30)
    expect(pitch).toBeCloseTo(43.2, 0)
    const r = (((100 - phase) % pitch) + pitch) % pitch
    expect(Math.min(r, pitch - r)).toBeLessThan(2)
  })
})

describe('detectStrip', () => {
  it('finds the strip, the band and all 16 pads on a tilted strip with a glossy holder top', () => {
    const scene = stripScene()
    const det = detect(scene)!
    expect(det).not.toBeNull()
    expect(Math.abs(det.width - scene.w)).toBeLessThan(0.15 * scene.w)
    expect(det.axis.slope).toBeCloseTo(0.04, 2)
    expect(det.band).not.toBeNull()
    expect(Math.abs(det.band![0] - scene.bandTop)).toBeLessThan(3)
    expect(det.pitch).toBeCloseTo(scene.pitch, 0)
    expect(det.fit).toBeGreaterThan(0.9)
    expect(padError(scene, det.ladder)).toBeLessThan(0.15 * scene.w)
    expect(det.paper).toBeNull()
  })

  it('still places the pads when several shadow lines are missing', () => {
    const scene = stripScene({ noShadow: [1, 2, 6, 9, 12] })
    const det = detect(scene)!
    expect(padError(scene, det.ladder)).toBeLessThan(0.15 * scene.w)
    expect(det.fit).toBeLessThan(0.8)
  })

  it('finds a white paper strip lying beside the test strip', () => {
    const scene = stripScene({ paperOffset: 75, paperWidth: 40 })
    const det = detect(scene)!
    expect(padError(scene, det.ladder)).toBeLessThan(0.15 * scene.w)
    expect(det.paper).not.toBeNull()
    expect(Math.abs(det.paper!.axis.x0 + det.paper!.axis.slope * 1000 - (340 + 0.04 * 1000 + 75))).toBeLessThan(6)
  })

  it("doesn't take a glossy streak across the holder for a paper strip", () => {
    // Beside the strip (2–4 strip widths away) and tilted 3° against it, like the reflections in
    // the first session's photos.
    const scene = stripScene({ streak: { x0: 200, slope: 0.04 + 0.055, width: 14 } })
    const det = detect(scene)!
    expect(padError(scene, det.ladder)).toBeLessThan(0.15 * scene.w)
    expect(det.paper).toBeNull()
  })

  it('returns null when there is no strip with colored pads', () => {
    const scene = stripScene({ pads: DEFAULT_PADS.map(() => [0.9, 0.9, 0.9]) })
    expect(detect(scene)).toBeNull()
  })
})

describe('detectStrip on paper', () => {
  // Proportioned like the second session's photos: the strip ~1.7 % of the photo's width, a pad
  // every 1.5 strip widths, the paper's lines ~1.8 strip widths apart.
  const paperScene = (o: StripSceneOptions = {}) =>
    stripScene({ onPaper: true, width: 1500, height: 2400, w: 26, pitch: 1.5, x0: 700, slope: 0.05, y1: 500, ...o })

  it('finds a strip lying on lined paper, with no holder or band', () => {
    const scene = paperScene()
    const det = detect(scene)!
    expect(det).not.toBeNull()
    expect(det.band).toBeNull()
    expect(det.paper).toBeNull()
    expect(Math.abs(det.width - scene.w)).toBeLessThan(0.15 * scene.w)
    expect(det.pitch).toBeCloseTo(scene.pitch, 0)
    expect(det.fit).toBeGreaterThan(0.9)
    expect(padError(scene, det.ladder)).toBeLessThan(0.15 * scene.w)
  })

  it('still finds it under a strongly tinted light', () => {
    // Paper and plastic both come out purple, as in the second session's box.
    const scene = paperScene({ lightTop: [0.62, 0.36, 0.97], lightBottom: [0.55, 0.31, 0.87] })
    const det = detect(scene)!
    expect(det.fit).toBeGreaterThan(0.9)
    expect(padError(scene, det.ladder)).toBeLessThan(0.15 * scene.w)
  })

  it("doesn't take the strip's end, on a darker floor below the paper, for a pad", () => {
    // The paper stops just below pad 16, so the handle's tip lies on cardboard.
    const scene = paperScene({ paperBottom: 500 + 15 * 39 + 1.5 * 26 })
    const det = detect(scene)!
    expect(padError(scene, det.ladder)).toBeLessThan(0.15 * scene.w)
  })

  it('works when the strip fills more of the photo', () => {
    const scene = paperScene({ width: 900, height: 1800, w: 34, x0: 420, slope: -0.03, y1: 380 })
    const det = detect(scene)!
    expect(det.fit).toBeGreaterThan(0.9)
    expect(padError(scene, det.ladder)).toBeLessThan(0.15 * scene.w)
  })

  it('returns null on paper when no pad is colored', () => {
    const scene = paperScene({ pads: DEFAULT_PADS.map(() => [0.9, 0.9, 0.9]) })
    expect(detect(scene)).toBeNull()
  })
})

describe('measurePads', () => {
  it('recovers the pad colors relative to the plastic, through the light falling off along the strip', () => {
    const scene = stripScene({ plastic: [1, 1, 1] })
    const det = detect(scene)!
    const readings = measurePads((r) => scene.region(r), padFrame(det.ladder), {})
    readings.forEach((p, k) => {
      expect(p.whiteSource).toBe('plastic')
      expect(p.warnings).toContain('white-plastic')
      expect(deltaE76(p.lab, linearToLab(DEFAULT_PADS[k], 'srgb'))).toBeLessThan(1.5)
    })
  })

  it('uses the paper strip when there is one, and clicked white points before that', () => {
    const scene = stripScene({ plastic: [0.8, 0.85, 0.95], paperOffset: 75, paperWidth: 40 })
    const det = detect(scene)!
    const frame = padFrame(det.ladder)
    const paper = measurePads((r) => scene.region(r), frame, { paper: det.paper })
    paper.forEach((p, k) => {
      expect(p.whiteSource).toBe('paper')
      // Paper reflects 0.97 of the light: the pads come out 3 % brighter than their reflectance.
      const want = linearToLab(DEFAULT_PADS[k].map((c) => c / 0.97) as [number, number, number], 'srgb')
      expect(deltaE76(p.lab, want)).toBeLessThan(1.5)
    })
    const top = { x: 340 + 0.04 * 500 + 75, y: 500 }
    const bottom = { x: 340 + 0.04 * 1300 + 75, y: 1300 }
    const points = measurePads((r) => scene.region(r), frame, { paper: det.paper, points: [top, bottom] })
    points.forEach((p) => expect(p.whiteSource).toBe('points'))
  })

  it('flags a reading with no usable white as uncorrected', () => {
    // A strongly colored "plastic" can't be white; with no paper or points there is nothing else.
    const scene = stripScene({ plastic: [0.9, 0.3, 0.1] })
    const ladder = { first: scene.centers[0], last: scene.centers[PAD_COUNT - 1], size: scene.w }
    const readings = measurePads((r) => scene.region(r), padFrame(ladder), {})
    readings.forEach((p) => {
      expect(p.whiteSource).toBe('none')
      expect(p.warnings).toContain('uncorrected')
      expect(p.lab).toEqual(p.labRaw)
    })
  })
})
