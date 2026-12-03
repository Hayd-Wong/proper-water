/** Blobs to and from base64 data URLs, for small images inside JSON files. */

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(bin)}`
}

export function dataUrlToBlob(url: string): Blob {
  const m = /^data:([\w.+-]+\/[\w.+-]+)?;base64,([A-Za-z0-9+/=]*)$/.exec(url)
  if (!m) throw new Error('not a base64 data URL')
  const bin = atob(m[2])
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: m[1] ?? '' })
}
