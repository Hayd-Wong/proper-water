/**
 * When a photo was taken, read from its EXIF data without a library.
 *
 * JPEG keeps EXIF in an APP1 segment and HEIC in an "Exif" item. Both hold the bytes "Exif\0\0"
 * followed by a TIFF structure, so we look for that marker near the start of the file.
 *
 * TIFF layout: a byte-order mark ("II" little-endian or "MM" big-endian), the number 42, then the
 * offset of the first image file directory (IFD). An IFD is a 2-byte entry count followed by
 * 12-byte entries: tag (2), type (2), count (4), and the value itself if it fits in 4 bytes,
 * otherwise its offset. All offsets count from the byte-order mark.
 *
 * The capture time is DateTimeOriginal (tag 0x9003) in the Exif sub-IFD (pointed to by tag
 * 0x8769), written as local time "YYYY:MM:DD HH:MM:SS". iPhones add the UTC offset as
 * OffsetTimeOriginal (0x9011), "+HH:MM". Fallbacks: DateTimeDigitized (0x9004), then DateTime
 * (0x0132) in IFD0.
 */

export interface ExifTime {
  /** Local time at the camera, "YYYY-MM-DDTHH:MM:SS". */
  local: string
  /** UTC offset at the camera, "+HH:MM" or "-HH:MM", when the photo records it. */
  offset: string | null
}

const MARKER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] // "Exif\0\0"
const TAG = {
  exifIfd: 0x8769,
  dateTime: 0x0132,
  original: 0x9003,
  digitized: 0x9004,
  offset: 0x9010,
  offsetOriginal: 0x9011,
} as const
const ASCII = 2

function find(bytes: Uint8Array, pattern: readonly number[], from: number): number {
  outer: for (let i = from; i <= bytes.length - pattern.length; i++) {
    for (let j = 0; j < pattern.length; j++) if (bytes[i + j] !== pattern[j]) continue outer
    return i
  }
  return -1
}

interface Entry {
  type: number
  count: number
  /** Where the entry's 4-byte value field sits, relative to the TIFF start. */
  field: number
}

function parseTiff(bytes: Uint8Array, base: number): ExifTime | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const fits = (off: number, n: number) => off >= 0 && base + off + n <= bytes.length
  if (!fits(0, 8)) return null
  const order = view.getUint16(base)
  const le = order === 0x4949 ? true : order === 0x4d4d ? false : null
  if (le === null || view.getUint16(base + 2, le) !== 42) return null
  const u16 = (off: number) => view.getUint16(base + off, le)
  const u32 = (off: number) => view.getUint32(base + off, le)

  const readIfd = (off: number): Map<number, Entry> | null => {
    if (!fits(off, 2)) return null
    const n = u16(off)
    if (n === 0 || n > 1000 || !fits(off + 2, n * 12)) return null
    const entries = new Map<number, Entry>()
    for (let k = 0; k < n; k++) {
      const e = off + 2 + k * 12
      entries.set(u16(e), { type: u16(e + 2), count: u32(e + 4), field: e + 8 })
    }
    return entries
  }

  const text = (e: Entry | undefined): string | null => {
    if (!e || e.type !== ASCII || e.count === 0 || e.count > 64) return null
    const off = e.count <= 4 ? e.field : u32(e.field)
    if (!fits(off, e.count)) return null
    let s = ''
    for (let k = 0; k < e.count; k++) {
      const c = bytes[base + off + k]
      if (c === 0) break
      s += String.fromCharCode(c)
    }
    return s.trim()
  }

  const ifd0 = readIfd(u32(4))
  if (!ifd0) return null
  const pointer = ifd0.get(TAG.exifIfd)
  const exif = pointer ? readIfd(u32(pointer.field)) : null

  const local =
    parseDateTime(text(exif?.get(TAG.original))) ??
    parseDateTime(text(exif?.get(TAG.digitized))) ??
    parseDateTime(text(ifd0.get(TAG.dateTime)))
  if (!local) return null
  const offset = parseOffset(text(exif?.get(TAG.offsetOriginal))) ?? parseOffset(text(exif?.get(TAG.offset)))
  return { local, offset }
}

/** "YYYY:MM:DD HH:MM:SS" → "YYYY-MM-DDTHH:MM:SS", or null for blanks, zeros and nonsense. */
export function parseDateTime(s: string | null): string | null {
  const m = s?.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
  if (!m) return null
  const [, y, mo, d, h, mi, se] = m
  const n = [y, mo, d, h, mi, se].map(Number)
  if (n[0] < 1990 || n[1] < 1 || n[1] > 12 || n[2] < 1 || n[2] > 31 || n[3] > 23 || n[4] > 59 || n[5] > 60) return null
  return `${y}-${mo}-${d}T${h}:${mi}:${se}`
}

function parseOffset(s: string | null): string | null {
  return s && /^[+-]\d{2}:\d{2}$/.test(s) ? s : null
}

/**
 * The capture time recorded in a photo, or null when it has none (screenshots, many edited or
 * re-saved copies). Pass the first few hundred kB of the file; EXIF sits near the start.
 */
export function readExifTime(bytes: Uint8Array): ExifTime | null {
  let from = 0
  // The marker can also appear inside other metadata; use the first one that parses.
  for (let tries = 0; tries < 4; tries++) {
    const at = find(bytes, MARKER, from)
    if (at < 0) return null
    const t = parseTiff(bytes, at + MARKER.length)
    if (t) return t
    from = at + MARKER.length
  }
  return null
}
