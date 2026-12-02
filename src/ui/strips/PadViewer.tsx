/**
 * A strip photo with its 16 pads drawn on it. Pinch or ⌘/Ctrl-scroll zooms, scroll or drag pans.
 * Drag pad 1's or pad 16's center to move that end of the ladder (the pads between follow), drag
 * any other part of a pad to nudge just that pad, click a pad to select it. In white-point mode a
 * click adds a white point.
 */

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { LoadedImage } from '../../image/decode'
import { PAD_COUNT, axisX, type PadLadder, type Pt, type StripAxis } from '../../strips/detect'
import { boxCorners, gapBox, padFrame, padSampleBox, type PadFrame, type WhitePoint, type WhiteSource } from '../../strips/pads'
import { COLORS, dot, strokePoly, tag, tagWidth, type Mapper } from '../calibrate/overlay'

export interface PadViewerApi {
  fit(): void
  zoom(factor: number): void
  /** Center on a photo point, zoomed so a few pads fill the view. */
  focus(p: Pt, padSize: number): void
  /** Photo pixel → page (client) coordinates. */
  imageToClient(p: Pt): Pt
}

interface Props {
  image: LoadedImage
  ladder: PadLadder
  nudges: (Pt | null)[]
  whitePoints: WhitePoint[]
  whiteSource: WhiteSource
  paper: { axis: StripAxis; width: number } | null
  /** Short label per pad, e.g. "1 Hard". */
  labels: string[]
  /** Pads with a warning are drawn amber. */
  warn: boolean[]
  selected: number | null
  selectedWhite: number | null
  mode: 'pads' | 'white'
  onSelect(k: number | null): void
  onSelectWhite(i: number | null): void
  onMoveEnd(which: 'first' | 'last', p: Pt): void
  onNudge(k: number, offset: Pt): void
  onAddWhite(p: Pt): void
  apiRef?: { current: PadViewerApi | null }
}

type Hit = { kind: 'end'; which: 'first' | 'last' } | { kind: 'pad'; k: number } | { kind: 'white'; i: number } | null

interface Gesture {
  hit: Hit
  pointerId: number
  sx: number
  sy: number
  ox: number
  oy: number
  start: Pt
  moved: boolean
  /** Where the dragged end or pad is now (photo pixels). */
  now?: Pt
}

const MAX_SCALE = 30
/** A white point covers this share of a pad's side either way (as measured in pads.ts). */
const POINT_HALF = 0.35
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function withNudge(nudges: (Pt | null)[], k: number, offset: Pt): (Pt | null)[] {
  const out = Array.from({ length: PAD_COUNT }, (_, i) => nudges[i] ?? null)
  out[k] = offset
  return out
}

function hitTest(frame: PadFrame, whitePoints: WhitePoint[], p: Pt, tol: number): Hit {
  const ends: ['first' | 'last', Pt][] = [
    ['first', frame.centers[0]],
    ['last', frame.centers[PAD_COUNT - 1]],
  ]
  for (const [which, c] of ends) if (Math.hypot(p.x - c.x, p.y - c.y) <= Math.max(tol, 0.3 * frame.size)) return { kind: 'end', which }
  for (let i = whitePoints.length - 1; i >= 0; i--) {
    const w = whitePoints[i]
    if (Math.hypot(p.x - w.x, p.y - w.y) <= Math.max(tol, POINT_HALF * frame.size)) return { kind: 'white', i }
  }
  for (let k = 0; k < PAD_COUNT; k++) {
    const c = frame.centers[k]
    const a = (p.x - c.x) * frame.u.x + (p.y - c.y) * frame.u.y
    const b = (p.x - c.x) * frame.v.x + (p.y - c.y) * frame.v.y
    if (Math.abs(a) <= frame.size / 2 && Math.abs(b) <= frame.size / 2) return { kind: 'pad', k }
  }
  return null
}

export function PadViewer(props: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef({ s: 1, ox: 0, oy: 0 })
  const fitScale = useRef(1)
  const gesture = useRef<Gesture | null>(null)
  const frameReq = useRef(0)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const propsRef = useRef(props)
  propsRef.current = props

  /** Ladder and nudges as shown, including a drag in progress. */
  const current = () => {
    const p = propsRef.current
    const g = gesture.current
    let ladder = p.ladder
    let nudges = p.nudges
    if (g?.moved && g.now && g.hit?.kind === 'end') ladder = { ...ladder, [g.hit.which]: g.now }
    if (g?.moved && g.now && g.hit?.kind === 'pad') nudges = withNudge(nudges, g.hit.k, g.now)
    return { ladder, nudges, frame: padFrame(ladder, nudges) }
  }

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
    ctx.imageSmoothingEnabled = s < 3
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(p.image.source, ox, oy, p.image.width * s, p.image.height * s)
    const m: Mapper = { x: (v) => ox + v * s, y: (v) => oy + v * s }
    const { frame } = current()
    const screenPitch = frame.pitch * s

    // The white reference areas.
    if (p.whiteSource === 'plastic' && screenPitch > 10) {
      for (let k = 0; k < PAD_COUNT - 1; k++) {
        const g = gapBox(frame, k)
        strokePoly(ctx, m, boxCorners(g.center, frame.u, frame.v, g.along[0], g.along[1], g.across[0], g.across[1]), COLORS.white, 1, [4, 3])
      }
    }
    if (p.whiteSource === 'paper' && p.paper) {
      const ys = [frame.centers[0].y - frame.pitch, frame.centers[PAD_COUNT - 1].y + frame.pitch]
      ctx.setLineDash([6, 4])
      ctx.strokeStyle = COLORS.white
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(m.x(axisX(p.paper.axis, ys[0])), m.y(ys[0]))
      ctx.lineTo(m.x(axisX(p.paper.axis, ys[1])), m.y(ys[1]))
      ctx.stroke()
      ctx.setLineDash([])
    }
    p.whitePoints.forEach((pt, i) => {
      const r = POINT_HALF * frame.size
      strokePoly(ctx, m, boxCorners(pt, frame.u, frame.v, -r, r, -r, r), i === p.selectedWhite ? COLORS.selected : COLORS.white, i === p.selectedWhite ? 3 : 2)
      dot(ctx, m, pt, 3, COLORS.white)
    })

    // Pads, their sampled middles and labels.
    for (let k = 0; k < PAD_COUNT; k++) {
      const sel = k === p.selected
      const color = sel ? COLORS.selected : p.warn[k] ? COLORS.warn : COLORS.marker
      const hs = frame.size / 2
      strokePoly(ctx, m, boxCorners(frame.centers[k], frame.u, frame.v, -hs, hs, -hs, hs), color, sel ? 3 : 1.5)
      if (screenPitch > 28) strokePoly(ctx, m, padSampleBox(frame, k), COLORS.sample, 1, [3, 3])
      if (screenPitch > 14 || sel) {
        const text = p.labels[k]
        const corners = boxCorners(frame.centers[k], frame.u, frame.v, -hs, hs, -hs, hs)
        const left = Math.min(...corners.map((q) => m.x(q.x)))
        tag(ctx, text, left - 8 - tagWidth(ctx, text), m.y(frame.centers[k].y) + 7, p.warn[k] ? COLORS.warn : '#ffffff')
      }
    }
    // Handles at pad 1 and pad 16.
    dot(ctx, m, frame.centers[0], 7, '#64d2ff')
    dot(ctx, m, frame.centers[PAD_COUNT - 1], 7, '#ff6bd5')
  }, [size])

  const drawRef = useRef(draw)
  drawRef.current = draw
  const requestDraw = useCallback(() => {
    if (frameReq.current) return
    frameReq.current = requestAnimationFrame(() => {
      frameReq.current = 0
      drawRef.current()
    })
  }, [])
  useEffect(
    () => () => {
      cancelAnimationFrame(frameReq.current)
      frameReq.current = 0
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

  /** Show the whole strip: fit its pads into the view, a little zoomed in from the whole photo. */
  const fitStrip = useCallback(() => {
    const { w, h } = size
    if (!w || !h) return
    const { frame } = current()
    const a = frame.centers[0]
    const b = frame.centers[PAD_COUNT - 1]
    const spanY = Math.abs(b.y - a.y) + 3 * frame.pitch
    const s = clamp(Math.min(h / spanY, w / (12 * frame.size)), fitScale.current, MAX_SCALE)
    const cx = (a.x + b.x) / 2
    const cy = (a.y + b.y) / 2
    view.current = { s, ox: w / 2 - cx * s, oy: h / 2 - cy * s }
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

  // A new photo opens fitted to its strip.
  const shownFor = useRef<LoadedImage | null>(null)
  useEffect(() => {
    if (size.w && shownFor.current !== props.image) {
      shownFor.current = props.image
      fit()
      fitStrip()
    }
  }, [props.image, size, fit, fitStrip])

  useEffect(() => {
    requestDraw()
  })

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const unit = e.deltaMode === 1 ? 16 : 1
      if (e.ctrlKey || e.metaKey) zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * unit * 0.01))
      else {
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
      fit: () => {
        fit()
        fitStrip()
      },
      zoom: (f) => zoomAt(size.w / 2, size.h / 2, f),
      focus: (pt, padSize) => {
        const s = clamp(size.h / (padSize * 8), fitScale.current, MAX_SCALE)
        view.current = { s, ox: size.w / 2 - pt.x * s, oy: size.h / 2 - pt.y * s }
        requestDraw()
      },
      imageToClient: (pt) => {
        const r = canvas.current!.getBoundingClientRect()
        const v = view.current
        return { x: r.left + v.ox + pt.x * v.s, y: r.top + v.oy + pt.y * v.s }
      },
    }
  })

  const local = (e: ReactPointerEvent) => {
    const r = canvas.current!.getBoundingClientRect()
    const v = view.current
    const sx = e.clientX - r.left
    const sy = e.clientY - r.top
    return { sx, sy, p: { x: (sx - v.ox) / v.s, y: (sy - v.oy) / v.s } }
  }

  return (
    <div className="viewer" ref={wrap}>
      <canvas
        ref={canvas}
        style={{ width: size.w, height: size.h, cursor: props.mode === 'white' ? 'crosshair' : 'default' }}
        onPointerDown={(e) => {
          if (e.button !== 0 && e.button !== 1) return
          try {
            e.currentTarget.setPointerCapture(e.pointerId)
          } catch {
            // The pointer was already gone (e.g. a cancelled touch); dragging still works inside the canvas.
          }
          const { sx, sy, p } = local(e)
          const { frame } = current()
          const hit = e.button === 0 ? hitTest(frame, props.whitePoints, p, 8 / view.current.s) : null
          gesture.current = { hit, pointerId: e.pointerId, sx, sy, ox: view.current.ox, oy: view.current.oy, start: p, moved: e.button === 1 }
        }}
        onPointerMove={(e) => {
          const g = gesture.current
          const { sx, sy, p } = local(e)
          if (!g || g.pointerId !== e.pointerId) {
            const hit = hitTest(current().frame, props.whitePoints, p, 8 / view.current.s)
            if (canvas.current && props.mode === 'pads') canvas.current.style.cursor = hit && hit.kind !== 'white' ? 'grab' : 'default'
            return
          }
          if (!g.moved && Math.hypot(sx - g.sx, sy - g.sy) > 4) g.moved = true
          if (!g.moved) return
          if (g.hit?.kind === 'end') g.now = p
          else if (g.hit?.kind === 'pad') {
            const base = props.nudges[g.hit.k] ?? { x: 0, y: 0 }
            g.now = { x: base.x + p.x - g.start.x, y: base.y + p.y - g.start.y }
          } else view.current = { ...view.current, ox: g.ox + sx - g.sx, oy: g.oy + sy - g.sy }
          requestDraw()
        }}
        onPointerUp={(e) => {
          const g = gesture.current
          gesture.current = null
          if (!g || g.pointerId !== e.pointerId) return
          if (g.moved) {
            if (g.now && g.hit?.kind === 'end') props.onMoveEnd(g.hit.which, g.now)
            else if (g.now && g.hit?.kind === 'pad') props.onNudge(g.hit.k, g.now)
            requestDraw()
            return
          }
          if (e.button !== 0) return
          const { p } = local(e)
          const hit = g.hit
          if (hit?.kind === 'white') props.onSelectWhite(hit.i)
          else if (props.mode === 'white') props.onAddWhite(p)
          else if (hit?.kind === 'end') props.onSelect(hit.which === 'first' ? 0 : PAD_COUNT - 1)
          else if (hit?.kind === 'pad') props.onSelect(hit.k)
          else {
            props.onSelect(null)
            props.onSelectWhite(null)
          }
        }}
        onPointerCancel={() => {
          gesture.current = null
          requestDraw()
        }}
      />
    </div>
  )
}
