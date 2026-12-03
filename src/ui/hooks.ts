import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { PhotoRow } from '../db/db'
import { isHeic, loadImage, releaseImage, type LoadedImage } from '../image/decode'

/**
 * The decoded image for a photo row; released when the photo changes. `missing` when the row has
 * no original file (a strip from a project file).
 */
export function usePhotoImage(photo: PhotoRow | undefined): { image: LoadedImage | null; error: string | null; missing: boolean } {
  const [state, setState] = useState<{ id: string | null; image: LoadedImage | null; error: string | null }>({
    id: null,
    image: null,
    error: null,
  })
  const id = photo?.id ?? null
  const blob = photo?.blob
  const hint = photo ? { heic: isHeic(photo), space: photo.sourceSpace } : {}
  useEffect(() => {
    if (!id || !blob) return
    let cancelled = false
    let loaded: LoadedImage | null = null
    loadImage(blob, hint).then(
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
  const missing = !!photo && !blob
  return state.id === id ? { image: state.image, error: state.error, missing } : { image: null, error: null, missing }
}

/** An object URL for a photo's original file, kept while the same photo is shown. */
export function usePhotoUrl(photo: Pick<PhotoRow, 'id' | 'blob'> | undefined): string | undefined {
  const [state, setState] = useState<{ id: string; url: string } | null>(null)
  const id = photo?.id ?? null
  const blob = photo?.blob
  useEffect(() => {
    if (!id || !blob) return
    const url = URL.createObjectURL(blob)
    setState({ id, url })
    return () => URL.revokeObjectURL(url)
    // Keyed on the id alone: Dexie returns a new Blob handle for the same file on every query.
  }, [id])
  return state && state.id === id ? state.url : undefined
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

/**
 * State remembered in this browser between visits (view choices and the like). Falls back to
 * plain state when storage is unavailable, e.g. in a private window.
 */
export function useStoredState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const s = localStorage.getItem(key)
      return s === null ? initial : (JSON.parse(s) as T)
    } catch {
      return initial
    }
  })
  const set = useCallback(
    (v: T) => {
      setValue(v)
      try {
        localStorage.setItem(key, JSON.stringify(v))
      } catch {
        // Not saved; the choice still applies for this visit.
      }
    },
    [key],
  )
  return [value, set]
}
