/** A magnified view around the pointer (or the selected sample) with the sampling guide drawn on it. */

import { useEffect, useRef } from 'react'
import { bottleTheta, type BottleEdges } from '../../calibration/geometry'
import type { LoadedImage } from '../../image/decode'
import { useStore, type Store } from '../hooks'
import type { HoverPoint } from './BottleViewer'
import { drawBlockGuide, type Mapper } from './overlay'

const DEG = Math.PI / 180
/** How much of the photo the loupe shows, in block heights. */
const SPAN_BLOCKS = 2.4

export function Loupe({
  image,
  hoverStore,
  fallback,
  blockSize,
  edges,
}: {
  image: LoadedImage | null
  hoverStore: Store<HoverPoint | null>
  fallback: HoverPoint | null
  blockSize: number
  edges: BottleEdges | null
}) {
  const hover = useStore(hoverStore)
  const pt = hover ?? fallback
  const ref = useRef<HTMLCanvasElement>(null)
  const px = pt?.x
  const py = pt?.y

  useEffect(() => {
    const c = ref.current
    if (!c) return
    const css = c.clientWidth || 260
    const dpr = window.devicePixelRatio || 1
    c.width = Math.round(css * dpr)
    c.height = Math.round(css * dpr)
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#16191d'
    ctx.fillRect(0, 0, css, css)
    if (!image || px === undefined || py === undefined) {
      ctx.fillStyle = '#9aa5b3'
      ctx.font = '13px system-ui, sans-serif'
      ctx.fillText('Point at a block to magnify it', 12, css / 2)
      return
    }
    const span = SPAN_BLOCKS * blockSize
    const k = css / span
    const sx = px - span / 2
    const sy = py - span / 2
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(image.source, sx, sy, span, span, 0, 0, css, css)
    const m: Mapper = { x: (v) => (v - sx) * k, y: (v) => (v - sy) * k }
    if (edges && (px <= edges.left || px >= edges.right)) return // off the bottle: nothing to sample
    const t = edges ? bottleTheta(px, edges) : NaN
    const cosTheta = Number.isFinite(t) ? Math.cos(t * DEG) : 1
    drawBlockGuide(ctx, m, { cx: px, cy: py, size: blockSize, cosTheta })
  }, [image, px, py, blockSize, edges])

  return <canvas ref={ref} className="loupe" aria-label="Magnified view of the photo around the pointer" />
}
