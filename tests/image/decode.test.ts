import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { detectSourceSpace } from '../../src/image/decode'

const ascii = (s: string) => new TextEncoder().encode(s)
const utf16be = (s: string) => {
  const out = new Uint8Array(s.length * 2)
  for (let i = 0; i < s.length; i++) {
    out[2 * i] = s.charCodeAt(i) >> 8
    out[2 * i + 1] = s.charCodeAt(i) & 0xff
  }
  return out
}
/** A fake JPEG start: SOI, an APP2 ICC_PROFILE marker, then the given profile bytes and some filler. */
function jpegWith(profile: Uint8Array): Uint8Array {
  const head = new Uint8Array([0xff, 0xd8, 0xff, 0xe2, 0x02, 0x30, ...ascii('ICC_PROFILE'), 0, 1, 1])
  const filler = new Uint8Array(500).map((_, i) => (i * 37) & 0xff)
  const out = new Uint8Array(head.length + profile.length + filler.length)
  out.set(head, 0)
  out.set(profile, head.length)
  out.set(filler, head.length + profile.length)
  return out
}

const MAC_P3 = '/System/Library/ColorSync/Profiles/Display P3.icc'

describe('detectSourceSpace', () => {
  it('finds a v2 profile named "Display P3" in ASCII', () => {
    expect(detectSourceSpace(jpegWith(ascii('descDisplay P3\0')))).toBe('display-p3')
  })

  it("finds Apple's v4 profile, which stores the name in UTF-16 (iPhone photos)", () => {
    expect(detectSourceSpace(jpegWith(utf16be('Display P3')))).toBe('display-p3')
  })

  it('treats sRGB-tagged, untagged and almost-matching files as sRGB', () => {
    expect(detectSourceSpace(jpegWith(ascii('sRGB IEC61966-2.1')))).toBe('srgb')
    expect(detectSourceSpace(jpegWith(new Uint8Array(0)))).toBe('srgb')
    expect(detectSourceSpace(jpegWith(ascii('Display P')))).toBe('srgb')
    expect(detectSourceSpace(new Uint8Array(0))).toBe('srgb')
  })

  it.runIf(existsSync(MAC_P3))("recognizes macOS's own Display P3 profile", () => {
    expect(detectSourceSpace(jpegWith(new Uint8Array(readFileSync(MAC_P3))))).toBe('display-p3')
  })
})
