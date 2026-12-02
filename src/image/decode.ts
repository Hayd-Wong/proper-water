/**
 * Opening photos and reading their pixels in the browser.
 *
 * Color management. An iPhone photo stores Display P3 values and says so in its embedded ICC
 * profile. When the browser draws it onto a canvas it converts the colors into the canvas's
 * color space. Reading into an sRGB canvas would clip the saturated yellows and oranges that P3
 * can hold and sRGB can't, so each photo is read in the space it was stored in: P3 photos into a
 * Display P3 canvas (Chrome and Safari support this), everything else into sRGB. That way the
 * numbers we analyse are the ones the camera wrote, and "clipped" really means the camera clipped.
 *
 * HEIC. Only Safari opens HEIC photos itself. Elsewhere they are decoded here with libheif (see
 * heicDecode.ts), which gives the stored Display P3 values; those go onto a Display P3 canvas, so
 * they are read back unchanged like any other photo.
 */

import type { PixelRegion, Rect } from '../calibration/sample'
import { LINEAR_8BIT, RGB_TO_XYZ, encode, type WorkingSpace } from '../color/spaces'
import { invert3 } from '../lib/mat3'
import type { DecodedPixels } from './heicDecode'

const P3_NAME = 'Display P3'

function indexOf(hay: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
    return i
  }
  return -1
}

/**
 * The space a photo's numbers are stored in: Display P3 when its embedded ICC profile is named
 * "Display P3" (ASCII in v2 profiles, UTF-16 in Apple's v4 profile), otherwise sRGB.
 * Pass the first few hundred kB of the file; the profile sits near the start.
 */
export function detectSourceSpace(bytes: Uint8Array): WorkingSpace {
  const ascii = new TextEncoder().encode(P3_NAME)
  const utf16 = new Uint8Array(ascii.length * 2)
  ascii.forEach((c, i) => (utf16[2 * i + 1] = c))
  return indexOf(bytes, ascii) >= 0 || indexOf(bytes, utf16) >= 0 ? 'display-p3' : 'srgb'
}

const support = new Map<WorkingSpace, boolean>()

/** Can this browser give us canvas pixels in `space`? */
export function canvasSupports(space: WorkingSpace): boolean {
  if (space === 'srgb') return true
  const known = support.get(space)
  if (known !== undefined) return known
  let ok = false
  try {
    const c = document.createElement('canvas')
    c.width = c.height = 1
    const ctx = c.getContext('2d', { colorSpace: space })
    ok = !!ctx && ctx.getContextAttributes().colorSpace === space
  } catch {
    ok = false
  }
  support.set(space, ok)
  return ok
}

/** The space to read a photo in: its own, if the browser can. */
export function readSpaceFor(source: WorkingSpace): WorkingSpace {
  return canvasSupports(source) ? source : 'srgb'
}

const IMAGE_EXT = /\.(jpe?g|png|heic|heif|webp|avif)$/i

export function isImageFile(f: File): boolean {
  return f.type.startsWith('image/') || IMAGE_EXT.test(f.name)
}

export function isHeic(f: { type: string; name: string }): boolean {
  return /heic|heif/i.test(f.type) || /\.(heic|heif)$/i.test(f.name)
}

export interface LoadedImage {
  /** What to draw from: the browser's own decoded image, or a canvas holding pixels decoded here (HEIC). */
  source: HTMLImageElement | HTMLCanvasElement
  width: number
  height: number
  /** Free the decoded pixels. */
  release(): void
}

/** Let the browser decode it (EXIF orientation applied, as the browser displays it). */
async function loadNative(blob: Blob): Promise<LoadedImage> {
  const url = URL.createObjectURL(blob)
  const img = new Image()
  img.decoding = 'async'
  img.src = url
  try {
    await img.decode()
  } catch {
    URL.revokeObjectURL(url)
    throw new Error("this browser couldn't open the image")
  }
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) }
}

const P3_TO_SRGB = (() => {
  const toXyz = RGB_TO_XYZ['display-p3']
  const fromXyz = invert3(RGB_TO_XYZ.srgb)
  return fromXyz.map((row) => [0, 1, 2].map((j) => row[0] * toXyz[0][j] + row[1] * toXyz[1][j] + row[2] * toXyz[2][j]))
})()
const ENCODE_STEPS = 16384
let encodeTable: Uint8ClampedArray | null = null

/**
 * 8-bit Display P3 pixels → 8-bit sRGB, in place, for browsers without a Display P3 canvas.
 * Colors outside sRGB clip, as they would if the browser converted them.
 */
export function p3ToSrgb8<T extends Uint8ClampedArray>(data: T): T {
  if (!encodeTable) {
    encodeTable = new Uint8ClampedArray(ENCODE_STEPS + 1)
    for (let i = 0; i <= ENCODE_STEPS; i++) encodeTable[i] = Math.round(encode(i / ENCODE_STEPS) * 255)
  }
  const enc = encodeTable
  const [m0, m1, m2] = P3_TO_SRGB
  const idx = (v: number) => (v <= 0 ? 0 : v >= 1 ? ENCODE_STEPS : Math.round(v * ENCODE_STEPS))
  for (let i = 0; i < data.length; i += 4) {
    const r = LINEAR_8BIT[data[i]]
    const g = LINEAR_8BIT[data[i + 1]]
    const b = LINEAR_8BIT[data[i + 2]]
    data[i] = enc[idx(m0[0] * r + m0[1] * g + m0[2] * b)]
    data[i + 1] = enc[idx(m1[0] * r + m1[1] * g + m1[2] * b)]
    data[i + 2] = enc[idx(m2[0] * r + m2[1] * g + m2[2] * b)]
  }
  return data
}

/**
 * Pixels decoded here, on a canvas tagged with their own color space, so drawing them shows the
 * right colors and reading them back gives the stored values.
 */
function canvasFromPixels(px: DecodedPixels, space: WorkingSpace): HTMLCanvasElement {
  const target = canvasSupports(space) ? space : 'srgb'
  const c = document.createElement('canvas')
  c.width = px.width
  c.height = px.height
  const ctx = c.getContext('2d', { colorSpace: target })
  if (!ctx) throw new Error('This browser has no canvas.')
  const data = space === 'display-p3' && target === 'srgb' ? p3ToSrgb8(px.data) : px.data
  ctx.putImageData(new ImageData(data, px.width, px.height, { colorSpace: target }), 0, 0)
  return c
}

/**
 * Decode a photo. The browser does it when it can; HEIC photos it can't open (everywhere but
 * Safari) are decoded here instead. `space` is the photo's own color space, from its profile.
 */
export async function loadImage(blob: Blob, hint: { heic?: boolean; space?: WorkingSpace } = {}): Promise<LoadedImage> {
  try {
    return await loadNative(blob)
  } catch (e) {
    if (!hint.heic) throw e
  }
  const { decodeHeic } = await import('./heic')
  const canvas = canvasFromPixels(await decodeHeic(blob), hint.space ?? 'srgb')
  return {
    source: canvas,
    width: canvas.width,
    height: canvas.height,
    release: () => {
      canvas.width = 0
      canvas.height = 0
    },
  }
}

export function releaseImage(image: LoadedImage): void {
  image.release()
}

/** Copy a rectangle of pixels 1:1 out of the photo, as values in `space`. */
export function readRegion(image: LoadedImage, rect: Rect, space: WorkingSpace): PixelRegion {
  const x0 = Math.max(0, Math.floor(rect.x0))
  const y0 = Math.max(0, Math.floor(rect.y0))
  const x1 = Math.min(image.width, Math.ceil(rect.x1))
  const y1 = Math.min(image.height, Math.ceil(rect.y1))
  const w = x1 - x0
  const h = y1 - y0
  if (w <= 0 || h <= 0) throw new Error('That spot is outside the photo.')
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { colorSpace: space, willReadFrequently: true })
  if (!ctx) throw new Error('This browser has no canvas to read pixels with.')
  ctx.drawImage(image.source, x0, y0, w, h, 0, 0, w, h)
  const id = ctx.getImageData(0, 0, w, h, { colorSpace: space })
  return { data: id.data, width: w, height: h, x0, y0, space }
}

export async function makeThumbnail(image: LoadedImage, maxSide = 320): Promise<Blob> {
  const k = Math.min(1, maxSide / Math.max(image.width, image.height))
  const w = Math.max(1, Math.round(image.width * k))
  const h = Math.max(1, Math.round(image.height * k))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('This browser has no canvas.')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image.source, 0, 0, w, h)
  // toDataURL rather than toBlob: browsers hold toBlob's callback to about once a second while
  // the tab is in the background, which made a batch upload crawl if you switched tabs.
  const url = c.toDataURL('image/jpeg', 0.85)
  if (!url.startsWith('data:image/jpeg')) throw new Error("couldn't make a thumbnail")
  const bin = atob(url.slice(url.indexOf(',') + 1))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: 'image/jpeg' })
}

export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('')
}
