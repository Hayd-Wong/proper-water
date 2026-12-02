import { useEffect, useState, useSyncExternalStore } from 'react'
import type { PhotoRow } from '../db/db'
import { loadImage, releaseImage, type LoadedImage } from '../image/decode'

/** The decoded image for a photo row; released when the photo changes. */
export function usePhotoImage(photo: PhotoRow | undefined): { image: LoadedImage | null; error: string | null } {
  const [state, setState] = useState<{ id: string | null; image: LoadedImage | null; error: string | null }>({
    id: null,
    image: null,
    error: null,
  })
  const id = photo?.id ?? null
  const blob = photo?.blob
  useEffect(() => {
    if (!id || !blob) return
    let cancelled = false
    let loaded: LoadedImage | null = null
    loadImage(blob).then(
      (img) => {
        if (cancelled) return releaseImage(img)
        loaded = img
        setState({ id, image: img, error: null })
      },
      (e: unknown) => {
        if (!cancelled) setState({ id, image: null, error: e instanceof Error ? e.message : String(e) })
      },
    )
    return () => {
      cancelled = true
      if (loaded) releaseImage(loaded)
    }
    // Keyed on the id alone: a photo's blob never changes.
  }, [id])
  return state.id === id ? { image: state.image, error: state.error } : { image: null, error: null }
}

/** An object URL for a blob, revoked on unmount. */
export function useObjectUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) return
    const u = URL.createObjectURL(blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob])
  return url
}

/** A tiny observable value, for things that change on every mouse move (kept out of React state). */
export interface Store<T> {
  get(): T
  set(v: T): void
  subscribe(fn: () => void): () => void
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial
  const subs = new Set<() => void>()
  return {
    get: () => value,
    set(v) {
      value = v
      subs.forEach((f) => f())
    },
    subscribe(fn) {
      subs.add(fn)
      return () => {
        subs.delete(fn)
      }
    },
  }
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get)
}
