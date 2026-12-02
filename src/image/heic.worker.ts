/// <reference lib="webworker" />
/**
 * Decodes HEIC photos off the main thread. libheif's WebAssembly is compiled synchronously when
 * it loads, which Chrome only allows in a worker, and a 24-megapixel photo takes about a second
 * to decode, which would freeze the page. Photos are decoded one at a time.
 */

import libheif, { type HeifDecoder } from 'libheif-js/libheif-wasm/libheif-bundle.mjs'
import { decodeHeicBytes, type HeicRequest, type HeicResponse } from './heicDecode'

const ctx = self as unknown as DedicatedWorkerGlobalScope
let decoder: HeifDecoder | null = null
let queue: Promise<void> = Promise.resolve()

ctx.onmessage = (ev: MessageEvent<HeicRequest>) => {
  const { id, bytes } = ev.data
  queue = queue.then(async () => {
    try {
      decoder ??= new (libheif().HeifDecoder)()
      const px = await decodeHeicBytes(decoder, new Uint8Array(bytes))
      ctx.postMessage({ id, ok: true, width: px.width, height: px.height, data: px.data.buffer } satisfies HeicResponse, [px.data.buffer])
    } catch (e) {
      ctx.postMessage({ id, ok: false, error: e instanceof Error ? e.message : String(e) } satisfies HeicResponse)
    }
  })
}
