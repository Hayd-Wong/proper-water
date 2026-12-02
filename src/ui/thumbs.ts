/**
 * Object URLs for photo thumbnails, made once per photo. Dexie hands back fresh row objects
 * (and fresh Blob handles) on every change, so making URLs from the rows would reload every
 * thumbnail in the grid each time anything is saved.
 */

import { useEffect } from 'react'
import type { PhotoKind, PhotoRow } from '../db/db'

const urls = new Map<string, { url: string; kind: PhotoKind }>()

export function thumbUrl(photo: Pick<PhotoRow, 'id' | 'thumb' | 'kind'>): string {
  let entry = urls.get(photo.id)
  if (!entry) {
    entry = { url: URL.createObjectURL(photo.thumb), kind: photo.kind }
    urls.set(photo.id, entry)
  }
  return entry.url
}

/**
 * Free the thumbnails of `kind` photos that are no longer in `photos`. It runs as an effect, so
 * by then the removed photos' images have already left the page. Pass undefined while the list
 * is still loading.
 */
export function useReleaseRemovedThumbs(kind: PhotoKind, photos: readonly Pick<PhotoRow, 'id'>[] | undefined): void {
  useEffect(() => {
    if (!photos) return
    const present = new Set(photos.map((p) => p.id))
    for (const [id, entry] of urls) {
      if (entry.kind !== kind || present.has(id)) continue
      URL.revokeObjectURL(entry.url)
      urls.delete(id)
    }
  }, [kind, photos])
}
