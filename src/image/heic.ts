/**
 * The page's side of the HEIC worker. The worker (and its 2 MB decoder) only loads when the first
 * HEIC photo needs decoding, and it shuts down after a quiet spell to give its memory back.
 */

import type { DecodedPixels, HeicRequest, HeicResponse } from './heicDecode'

const IDLE_MS = 30_000

let worker: Worker | null = null
let nextId = 1
let idleTimer: ReturnType<typeof setTimeout> | undefined
const waiting = new Map<number, { resolve: (px: DecodedPixels) => void; reject: (e: Error) => void }>()

function stop(reason: Error) {
  for (const w of waiting.values()) w.reject(reason)
  waiting.clear()
  worker?.terminate()
  worker = null
}

function getWorker(): Worker {
  clearTimeout(idleTimer)
  if (worker) return worker
  const w = new Worker(new URL('./heic.worker.ts', import.meta.url), { type: 'module' })
  w.onmessage = (ev: MessageEvent<HeicResponse>) => {
    const r = ev.data
    const job = waiting.get(r.id)
    if (!job) return
    waiting.delete(r.id)
    if (r.ok) job.resolve({ width: r.width, height: r.height, data: new Uint8ClampedArray(r.data) })
    else job.reject(new Error(r.error))
    if (waiting.size === 0) idleTimer = setTimeout(() => stop(new Error('stopped')), IDLE_MS)
  }
  w.onerror = (ev) => stop(new Error(`the HEIC decoder stopped${ev.message ? ` (${ev.message})` : ''}`))
  worker = w
  return w
}

/** Decode a HEIC photo to RGBA pixels in its own color space (see heicDecode.ts). */
export async function decodeHeic(blob: Blob): Promise<DecodedPixels> {
  const bytes = await blob.arrayBuffer()
  const w = getWorker()
  const id = nextId++
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    w.postMessage({ id, bytes } satisfies HeicRequest, [bytes])
  })
}
