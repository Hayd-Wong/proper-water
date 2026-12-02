import { describe, expect, it } from 'vitest'
import { parseDateTime, readExifTime } from '../../src/strips/exif'

const ASCII = 2
const LONG = 4
const enc = (s: string) => new TextEncoder().encode(`${s}\0`)

interface Tag {
  tag: number
  text?: string
}

/** A TIFF block like a camera writes: IFD0, optionally pointing to an Exif IFD, values after each IFD. */
function tiff(le: boolean, ifd0: Tag[], exif: Tag[] | null): Uint8Array {
  const buf = new Uint8Array(4096)
  const dv = new DataView(buf.buffer)
  buf.set(le ? [0x49, 0x49] : [0x4d, 0x4d], 0)
  dv.setUint16(2, 42, le)
  dv.setUint32(4, 8, le)
  let free = 8
  const write = (tags: { tag: number; type: number; count: number; bytes?: Uint8Array; value?: number }[]) => {
    const at = free
    free = at + 2 + tags.length * 12 + 4
    dv.setUint16(at, tags.length, le)
    const fields: number[] = []
    tags.forEach((t, k) => {
      const e = at + 2 + k * 12
      dv.setUint16(e, t.tag, le)
      dv.setUint16(e + 2, t.type, le)
      dv.setUint32(e + 4, t.count, le)
      fields.push(e + 8)
      if (t.bytes && t.bytes.length > 4) {
        dv.setUint32(e + 8, free, le)
        buf.set(t.bytes, free)
        free += t.bytes.length + (t.bytes.length % 2)
      } else if (t.bytes) buf.set(t.bytes, e + 8)
      else dv.setUint32(e + 8, t.value ?? 0, le)
    })
    dv.setUint32(at + 2 + tags.length * 12, 0, le)
    return fields
  }
  const ascii = (t: Tag) => ({ tag: t.tag, type: ASCII, count: enc(t.text!).length, bytes: enc(t.text!) })
  const ifd0Tags = ifd0.map(ascii)
  const pointerAt = exif ? ifd0Tags.length : -1
  const fields0 = write([...ifd0Tags, ...(exif ? [{ tag: 0x8769, type: LONG, count: 1, value: 0 }] : [])])
  if (exif) {
    const exifAt = free
    write(exif.map(ascii))
    dv.setUint32(fields0[pointerAt], exifAt, le)
  }
  return buf.slice(0, free)
}

/** SOI, then an APP1 "Exif" segment holding `t`, then some stand-in image data. */
function jpeg(t: Uint8Array, junkBefore: Uint8Array = new Uint8Array(0)): Uint8Array {
  const head = [0xff, 0xd8, ...junkBefore, 0xff, 0xe1, ((t.length + 8) >> 8) & 0xff, (t.length + 8) & 0xff]
  const marker = [0x45, 0x78, 0x69, 0x66, 0, 0]
  const tail = new Uint8Array(300).map((_, i) => (i * 61 + 7) & 0xff)
  return new Uint8Array([...head, ...marker, ...t, ...tail])
}

const IPHONE = [
  { tag: 0x9003, text: '2026:11:18 09:41:05' },
  { tag: 0x9011, text: '-05:00' },
]

describe('readExifTime', () => {
  it('reads DateTimeOriginal and its UTC offset (big-endian, as iPhones write)', () => {
    const t = jpeg(tiff(false, [{ tag: 0x0132, text: '2026:11:20 08:00:00' }], IPHONE))
    expect(readExifTime(t)).toEqual({ local: '2026-11-18T09:41:05', offset: '-05:00' })
  })

  it('reads little-endian files the same way', () => {
    expect(readExifTime(jpeg(tiff(true, [], IPHONE)))).toEqual({ local: '2026-11-18T09:41:05', offset: '-05:00' })
  })

  it('falls back to IFD0 DateTime when there is no capture time', () => {
    expect(readExifTime(jpeg(tiff(false, [{ tag: 0x0132, text: '2026:11:19 14:02:00' }], null)))).toEqual({
      local: '2026-11-19T14:02:00',
      offset: null,
    })
    const zeros = [{ tag: 0x9003, text: '0000:00:00 00:00:00' }]
    expect(readExifTime(jpeg(tiff(true, [{ tag: 0x0132, text: '2026:11:19 14:02:00' }], zeros)))?.local).toBe('2026-11-19T14:02:00')
  })

  it('skips a stray "Exif" marker that is not followed by TIFF data', () => {
    const stray = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8])
    expect(readExifTime(jpeg(tiff(false, [], IPHONE), stray))?.local).toBe('2026-11-18T09:41:05')
  })

  it('returns null, without throwing, for photos with no or broken EXIF', () => {
    expect(readExifTime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]))).toBeNull()
    expect(readExifTime(new Uint8Array(0))).toBeNull()
    const whole = jpeg(tiff(false, [], IPHONE))
    for (const cut of [12, 20, 40, 60]) expect(readExifTime(whole.slice(0, cut))).toBeNull()
  })
})

describe('parseDateTime', () => {
  it('accepts EXIF times and rejects blanks and impossible values', () => {
    expect(parseDateTime('2026:12:02 18:30:59')).toBe('2026-12-02T18:30:59')
    expect(parseDateTime('    :  :     :  :  ')).toBeNull()
    expect(parseDateTime('2026:13:01 00:00:00')).toBeNull()
    expect(parseDateTime('2026:12:02 25:00:00')).toBeNull()
    expect(parseDateTime(null)).toBeNull()
  })
})
