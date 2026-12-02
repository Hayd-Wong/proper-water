/**
 * Decoding HEIC photos (the iPhone's default format) with libheif compiled to WebAssembly, for
 * browsers that can't open them themselves (Chrome, Edge and Firefox can't; Safari can).
 *
 * libheif returns the pixel values as stored, in the photo's own color space (Display P3 on an
 * iPhone), with the photo's rotation applied. Checked against Apple's own decoder on an iPhone
 * photo: after converting both to sRGB they agree to 0.55 levels on average; patches encoded by
 * Apple's HEIC encoder come back within 1 level of the values that went in.
 */

import type { HeifDecoder } from 'libheif-js/libheif-wasm/libheif-bundle.mjs'

export interface DecodedPixels {
  width: number
  height: number
  /** Interleaved RGBA, 8 bits per channel, in the photo's own color space. */
  data: Uint8ClampedArray<ArrayBuffer>
}

/** Messages between the page and the HEIC worker. */
export interface HeicRequest {
  id: number
  bytes: ArrayBuffer
}

export type HeicResponse =
  | { id: number; ok: true; width: number; height: number; data: ArrayBuffer }
  | { id: number; ok: false; error: string }

/** Decode the file's primary image. Reuse one decoder: each call frees the previous file's data. */
export async function decodeHeicBytes(decoder: HeifDecoder, bytes: Uint8Array): Promise<DecodedPixels> {
  const images = decoder.decode(bytes)
  if (images.length === 0) throw new Error("couldn't read this HEIC file")
  try {
    const image = images.find((i) => i.is_primary()) ?? images[0]
    const width = image.get_width()
    const height = image.get_height()
    const data = new Uint8ClampedArray(width * height * 4)
    await new Promise<void>((resolve, reject) =>
      image.display({ data, width, height }, (result) => (result ? resolve() : reject(new Error("couldn't decode this HEIC photo")))),
    )
    return { width, height, data }
  } finally {
    for (const i of images) i.free()
  }
}
