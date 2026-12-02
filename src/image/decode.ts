/**
 * Opening photos and reading their pixels in the browser.
 *
 * Color management. An iPhone photo stores Display P3 values and says so in its embedded ICC
 * profile. When the browser draws it onto a canvas it converts the colors into the canvas's
 * color space. Reading into an sRGB canvas would clip the saturated yellows and oranges that P3
 * can hold and sRGB can't, so each photo is read in the space it was stored in: P3 photos into a
 * Display P3 canvas (Chrome and Safari support this), everything else into sRGB. That way the
 * numbers we analyse are the ones the camera wrote, and "clipped" really means the camera clipped.
 */

import type { PixelRegion, Rect } from '../calibration/sample'
import type { WorkingSpace } from '../color/spaces'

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

export function isHeic(f: File): boolean {
  return /heic|heif/i.test(f.type) || /\.(heic|heif)$/i.test(f.name)
}

export interface LoadedImage {
  img: HTMLImageElement
  width: number
  height: number
  url: string
}

/** Decode a photo (EXIF orientation applied, as the browser displays it). */
export async function loadImage(blob: Blob): Promise<LoadedImage> {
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
  return { img, width: img.naturalWidth, height: img.naturalHeight, url }
}

export function releaseImage(image: LoadedImage): void {
  URL.revokeObjectURL(image.url)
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
  ctx.drawImage(image.img, x0, y0, w, h, 0, 0, w, h)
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
  ctx.drawImage(image.img, 0, 0, w, h)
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
