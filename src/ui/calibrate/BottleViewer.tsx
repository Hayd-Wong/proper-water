/**
 * The bottle photo with zoom and pan, the bottle-edge lines, sampled blocks, and a live guide
 * under the pointer showing exactly which pixels a click would sample.
 */

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { bottleTheta, flatZone, type BottleEdges } from '../../calibration/geometry'
import { sampleRect, type BlockGeometry } from '../../calibration/sample'
import type { LoadedImage } from '../../image/decode'
import { COLORS, drawBlockGuide, strokeRect, tag, tagWidth, vline, type Mapper } from './overlay'

export interface Marker {
  key: string
  x: number
  y: number
  size: number
  cosTheta: number
  label: string
  warn: boolean
  selected: boolean
}

export interface HoverPoint {
  x: number
  y: number
}

export interface ViewerApi {
  fit(): void
  zoom(factor: number): void
  /** Center on a photo point, zoomed so a block is easy to see. */
  focus(x: number, y: number, blockSize: number): void
  /** Photo pixel → page (client) coordinates. */
  imageToClient(x: number, y: number): { x: number; y: number }
}

interface Props {
  image: LoadedImage
  edges: BottleEdges | null
  blockSize: number
  mode: 'sample' | 'edges'
  pendingEdge: number | null
  markers: Marker[]
  cursorLabel: string
  onSample(x: number, y: number): void
  onEdgeClick(x: number): void
  onEdgesChange(e: BottleEdges): void
  onHover(p: HoverPoint | null): void
  apiRef?: { current: ViewerApi | null }
}

interface Gesture {
  kind: 'pan' | 'edge'
  which?: 'left' | 'right'
  pointerId: number
  sx: number
  sy: number
  ox: number
  oy: number
  moved: boolean
  edges?: BottleEdges
}

const DEG = Math.PI / 180
const MAX_SCALE = 40
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function geometry(edges: BottleEdges | null, size: number, x: number, y: number): { g: BlockGeometry; theta: number | null } {
  const t = edges ? bottleTheta(x, edges) : NaN
  const theta = Number.isFinite(t) ? t : null
  return { g: { cx: x, cy: y, size, cosTheta: theta === null ? 1 : Math.cos(theta * DEG) }, theta }
}

export function BottleViewer(props: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef({ s: 1, ox: 0, oy: 0 })
  const fitScale = useRef(1)
  const hover = useRef<HoverPoint | null>(null)
  const gesture = useRef<Gesture | null>(null)
  const frame = useRef(0)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const propsRef = useRef(props)
  propsRef.current = props

  const draw = useCallback(() => {
    const c = canvas.current
    const { w, h } = size
    if (!c || !w || !h) return
    const dpr = window.devicePixelRatio || 1
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr)
      c.height = Math.round(h * dpr)
    }
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#16191d'
    ctx.fillRect(0, 0, w, h)

    const p = propsRef.current
    const { s, ox, oy } = view.current
    const img = p.image
    ctx.imageSmoothingEnabled = s < 3
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img.source, ox, oy, img.width * s, img.height * s)
    const m: Mapper = { x: (v) => ox + v * s, y: (v) => oy + v * s }
    const top = m.y(0)
    const bottom = m.y(img.height)

    const edges = gesture.current?.edges ?? p.edges
    if (edges) {
      // Shade the parts of the photo more than 30° around the curve.
      const [fl, fr] = flatZone(edges)
      ctx.fillStyle = COLORS.shade
      ctx.fillRect(m.x(0), top, m.x(fl) - m.x(0), bottom - top)
      ctx.fillRect(m.x(fr), top, m.x(img.width) - m.x(fr), bottom - top)
      vline(ctx, m.x(fl), top, bottom, COLORS.edge, 1, [2, 4])
      vline(ctx, m.x(fr), top, bottom, COLORS.edge, 1, [2, 4])
      vline(ctx, m.x((edges.left + edges.right) / 2), top, bottom, COLORS.edge, 1, [8, 6])
      vline(ctx, m.x(edges.left), top, bottom, COLORS.edge, 2)
      vline(ctx, m.x(edges.right), top, bottom, COLORS.edge, 2)
      const labelY = Math.max(top, 0) + 22
      tag(ctx, '−30°', m.x(fl) + 4, labelY, COLORS.edge)
      tag(ctx, '+30°', m.x(fr) + 4, labelY, COLORS.edge)
    }

    for (const mk of p.markers) {
      const r = sampleRect({ cx: mk.x, cy: mk.y, size: mk.size, cosTheta: mk.cosTheta })
      strokeRect(ctx, m, r, mk.selected ? COLORS.selected : mk.warn ? COLORS.warn : COLORS.marker, mk.selected ? 3 : 1.5)
      if (s * mk.size > 18 || mk.selected) tag(ctx, mk.label, m.x(r.x0), m.y(r.y0) - 3, mk.warn ? COLORS.warn : '#ffffff')
    }

    const hv = hover.current
    const g0 = gesture.current
    if (hv && !(g0 && g0.moved)) {
      if (p.mode === 'sample') {
        const { g, theta } = geometry(edges, p.blockSize, hv.x, hv.y)
        const outside = !!edges && (hv.x <= edges.left || hv.x >= edges.right)
        if (!outside) drawBlockGuide(ctx, m, g)
        const steep = outside || (theta !== null && Math.abs(theta) > 30)
        const text = outside
          ? `${p.cursorLabel}  · outside the bottle`
          : `${p.cursorLabel}${theta !== null ? `  θ ${theta.toFixed(0)}°` : ''}`
        // Label to the right of the guide, or to its left when it would run off the viewer.
        const half = outside ? 0 : (g.size * g.cosTheta) / 2
        const tw = tagWidth(ctx, text)
        let tx = m.x(hv.x + half) + 8
        if (tx + tw > w - 4) tx = Math.max(4, m.x(hv.x - half) - 8 - tw)
        tag(ctx, text, tx, m.y(hv.y) + 6, steep ? COLORS.warn : '#ffffff')
      } else {
        vline(ctx, m.x(hv.x), top, bottom, COLORS.edge, 1, [6, 4])
      }
    }

    if (p.mode === 'edges') {
      if (p.pendingEdge !== null) vline(ctx, m.x(p.pendingEdge), top, bottom, COLORS.edge, 2)
      const msg = p.pendingEdge === null ? "Click the bottle's left edge" : 'Now click its right edge'
      ctx.font = '700 15px system-ui, -apple-system, sans-serif'
      const tw = ctx.measureText(msg).width
      ctx.fillStyle = 'rgba(0,0,0,0.75)'
      ctx.fillRect(w / 2 - tw / 2 - 12, 10, tw + 24, 30)
      ctx.fillStyle = COLORS.edge
      ctx.fillText(msg, w / 2 - tw / 2, 31)
    }
  }, [size])

  // The frame callback always calls the latest draw (a pending frame must not run a stale one).
  const drawRef = useRef(draw)
  drawRef.current = draw

  const requestDraw = useCallback(() => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      drawRef.current()
    })
  }, [])

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current)
      frame.current = 0
    },
    [],
  )

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      setSize({ w: Math.round(r.width), h: Math.round(r.height) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fit = useCallback(() => {
    const { w, h } = size
    const img = propsRef.current.image
    if (!w || !h) return
    const s = Math.min(w / img.width, h / img.height) * 0.98
    fitScale.current = s
    view.current = { s, ox: (w - img.width * s) / 2, oy: (h - img.height * s) / 2 }
    requestDraw()
  }, [size, requestDraw])

  const zoomAt = useCallback(
    (px: number, py: number, factor: number) => {
      const v = view.current
      const s = clamp(v.s * factor, fitScale.current * 0.5, MAX_SCALE)
      const k = s / v.s
      view.current = { s, ox: px - (px - v.ox) * k, oy: py - (py - v.oy) * k }
      requestDraw()
    },
    [requestDraw],
  )

  const applyFocus = useCallback(
    (x: number, y: number, blockSize: number) => {
      const s = clamp(size.h / (blockSize * 8), fitScale.current, MAX_SCALE)
      view.current = { s, ox: size.w / 2 - x * s, oy: size.h / 2 - y * s }
      requestDraw()
    },
    [size, requestDraw],
  )

  // Fit when a new photo opens (and once the viewer has a size). A focus asked for before then
  // (e.g. "Show on photo" for a block on another photo) is applied right after that first fit.
  const fittedFor = useRef<LoadedImage | null>(null)
  const pendingFocus = useRef<{ x: number; y: number; blockSize: number } | null>(null)
  useEffect(() => {
    if (size.w && fittedFor.current !== props.image) {
      fittedFor.current = props.image
      fit()
      const f = pendingFocus.current
      pendingFocus.current = null
      if (f) applyFocus(f.x, f.y, f.blockSize)
    }
  }, [props.image, size, fit, applyFocus])

  // Redraw whenever the props change.
  useEffect(() => {
    requestDraw()
  })

  // Pinch (or ⌘/Ctrl + scroll) zooms; plain scrolling pans.
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const unit = e.deltaMode === 1 ? 16 : 1
      if (e.ctrlKey || e.metaKey) {
        zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * unit * 0.01))
      } else {
        const v = view.current
        view.current = { ...v, ox: v.ox - e.deltaX * unit, oy: v.oy - e.deltaY * unit }
        requestDraw()
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt, requestDraw])

  useEffect(() => {
    if (!props.apiRef) return
    props.apiRef.current = {
      fit,
      zoom: (factor) => zoomAt(size.w / 2, size.h / 2, factor),
      focus: (x, y, blockSize) => {
        if (!size.w || fittedFor.current !== props.image) pendingFocus.current = { x, y, blockSize }
        else applyFocus(x, y, blockSize)
      },
      imageToClient: (x, y) => {
        const r = canvas.current!.getBoundingClientRect()
        const v = view.current
        return { x: r.left + v.ox + x * v.s, y: r.top + v.oy + y * v.s }
      },
    }
  })

  const local = (e: ReactPointerEvent) => {
    const r = canvas.current!.getBoundingClientRect()
    const v = view.current
    const sx = e.clientX - r.left
    const sy = e.clientY - r.top
    return { sx, sy, x: (sx - v.ox) / v.s, y: (sy - v.oy) / v.s }
  }

  const edgeHit = (sx: number): 'left' | 'right' | null => {
    const e = propsRef.current.edges
    if (!e) return null
    const v = view.current
    if (Math.abs(sx - (v.ox + e.left * v.s)) <= 6) return 'left'
    if (Math.abs(sx - (v.ox + e.right * v.s)) <= 6) return 'right'
    return null
  }

  return (
    <div className="viewer" ref={wrap}>
      <canvas
        ref={canvas}
        style={{ width: size.w, height: size.h }}
        onPointerDown={(e) => {
          if (e.button !== 0 && e.button !== 1) return
          try {
            e.currentTarget.setPointerCapture(e.pointerId)
          } catch {
            // The pointer was already gone (e.g. a cancelled touch); dragging still works inside the canvas.
          }
          const p = local(e)
          // A tap has no hover before it, so show the guide where the finger lands.
          hover.current = { x: p.x, y: p.y }
          props.onHover(hover.current)
          const which = props.mode === 'sample' && e.button === 0 ? edgeHit(p.sx) : null
          gesture.current = {
            kind: which ? 'edge' : 'pan',
            which: which ?? undefined,
            pointerId: e.pointerId,
            sx: p.sx,
            sy: p.sy,
            ox: view.current.ox,
            oy: view.current.oy,
            moved: e.button === 1,
          }
        }}
        onPointerMove={(e) => {
          const p = local(e)
          hover.current = { x: p.x, y: p.y }
          props.onHover(hover.current)
          const g = gesture.current
          if (g && g.pointerId === e.pointerId) {
            const dx = p.sx - g.sx
            const dy = p.sy - g.sy
            if (!g.moved && Math.hypot(dx, dy) > 4) g.moved = true
            if (g.moved && g.kind === 'pan') view.current = { ...view.current, ox: g.ox + dx, oy: g.oy + dy }
            if (g.moved && g.kind === 'edge' && props.edges && g.which) {
              const next = { ...(g.edges ?? props.edges), [g.which]: clamp(p.x, 0, props.image.width) }
              if (next.right - next.left >= 10) g.edges = next
            }
          }
          requestDraw()
        }}
        onPointerUp={(e) => {
          const g = gesture.current
          gesture.current = null
          if (!g || g.pointerId !== e.pointerId) return
          if (g.kind === 'edge' && g.edges) {
            props.onEdgesChange(g.edges)
            return
          }
          if (g.moved || e.button !== 0) return
          const p = local(e)
          if (p.x < 0 || p.y < 0 || p.x >= props.image.width || p.y >= props.image.height) return
          if (props.mode === 'edges') props.onEdgeClick(p.x)
          else props.onSample(p.x, p.y)
        }}
        onPointerCancel={() => {
          gesture.current = null
          requestDraw()
        }}
        onPointerLeave={() => {
          hover.current = null
          props.onHover(null)
          requestDraw()
        }}
      />
    </div>
  )
}
