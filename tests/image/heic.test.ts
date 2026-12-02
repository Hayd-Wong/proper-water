import { readFileSync } from 'node:fs'
import libheif from 'libheif-js/libheif-wasm/libheif-bundle.mjs'
import { describe, expect, it } from 'vitest'
import { detectSourceSpace, p3ToSrgb8 } from '../../src/image/decode'
import { decodeHeicBytes, type DecodedPixels } from '../../src/image/heicDecode'

/**
 * A synthetic 256×128 HEIC made with macOS's own encoder (sips) from these 8-bit Display P3
 * values: 4 × 2 patches of 64 px, tagged with the Display P3 profile.
 */
const FIXTURE = new URL('../fixtures/patches-p3.heic', import.meta.url)
const PATCHES = [
  [220, 60, 50],
  [60, 180, 70],
  [50, 80, 210],
  [240, 200, 40],
  [230, 120, 30],
  [150, 60, 160],
  [128, 128, 128],
  [245, 245, 240],
]

/** Mean RGB of the middle 32×32 of patch k. */
function patchMean(px: DecodedPixels, k: number): number[] {
  const y0 = Math.floor(k / 4) * 64 + 16
  const x0 = (k % 4) * 64 + 16
  const sum = [0, 0, 0]
  for (let y = y0; y < y0 + 32; y++)
    for (let x = x0; x < x0 + 32; x++) for (let c = 0; c < 3; c++) sum[c] += px.data[4 * (y * px.width + x) + c]
  return sum.map((s) => s / 1024)
}

describe('HEIC decoding (libheif)', () => {
  const decoder = new (libheif().HeifDecoder)()

  it('gives back the Display P3 values that were encoded', async () => {
    const bytes = new Uint8Array(readFileSync(FIXTURE))
    expect(detectSourceSpace(bytes)).toBe('display-p3')
    const px = await decodeHeicBytes(decoder, bytes)
    expect([px.width, px.height]).toEqual([256, 128])
    PATCHES.forEach((want, k) => {
      const got = patchMean(px, k)
      for (let c = 0; c < 3; c++) expect(Math.abs(got[c] - want[c])).toBeLessThanOrEqual(1.5)
    })
  })

  it('can decode one file after another with the same decoder', async () => {
    const bytes = new Uint8Array(readFileSync(FIXTURE))
    const a = await decodeHeicBytes(decoder, bytes)
    const b = await decodeHeicBytes(decoder, bytes)
    expect(b.data).toEqual(a.data)
  })

  it('says so when a file is not HEIC', async () => {
    await expect(decodeHeicBytes(decoder, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]))).rejects.toThrow(/couldn't read/)
  })
})

describe('Display P3 → sRGB, for browsers without a P3 canvas', () => {
  it('matches the color math and macOS, and clips colors outside sRGB', () => {
    const px = new Uint8ClampedArray([255, 255, 255, 255, 128, 128, 128, 255, 220, 60, 50, 255, 60, 180, 70, 255, 0, 255, 0, 255])
    p3ToSrgb8(px)
    const at = (i: number) => [...px.slice(4 * i, 4 * i + 3)]
    expect(at(0)).toEqual([255, 255, 255])
    expect(at(1)).toEqual([128, 128, 128])
    // macOS converts these to (239, 35, 36) and (0, 183, 49); P3 green's red goes below 0 and clips.
    const close = (got: number[], want: number[]) => got.forEach((v, c) => expect(Math.abs(v - want[c])).toBeLessThanOrEqual(1))
    close(at(2), [239, 35, 36])
    close(at(3), [0, 183, 49])
    expect(at(4)).toEqual([0, 255, 0])
    expect(px[3]).toBe(255)
  })
})
