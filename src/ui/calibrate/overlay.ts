/** Drawing helpers shared by the photo viewer and the loupe. */

import { blockRect, sampleRect, whiteBands, type BlockGeometry, type Rect } from '../../calibration/sample'

export const COLORS = {
  block: 'rgba(255,255,255,0.9)',
  sample: '#ffd60a',
  white: '#64d2ff',
  edge: '#30d158',
  warn: '#ff9f0a',
  marker: '#ffffff',
  selected: '#0a84ff',
  shade: 'rgba(0,0,0,0.38)',
}

/** Maps photo coordinates to canvas coordinates. */
export interface Mapper {
  x(v: number): number
  y(v: number): number
}

export function strokeRect(ctx: CanvasRenderingContext2D, m: Mapper, r: Rect, color: string, width: number, dash: number[] = []) {
  const x = m.x(r.x0)
  const y = m.y(r.y0)
  const w = m.x(r.x1) - x
  const h = m.y(r.y1) - y
  ctx.setLineDash(dash)
  ctx.lineWidth = width + 2
  ctx.strokeStyle = 'rgba(0,0,0,0.65)'
  ctx.strokeRect(x, y, w, h)
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.strokeRect(x, y, w, h)
  ctx.setLineDash([])
}

/** The block outline, its sampled middle and the white bands above and below. */
export function drawBlockGuide(ctx: CanvasRenderingContext2D, m: Mapper, g: BlockGeometry, sampleColor = COLORS.sample) {
  strokeRect(ctx, m, blockRect(g), COLORS.block, 1)
  for (const b of whiteBands(g)) strokeRect(ctx, m, b, COLORS.white, 1, [4, 3])
  strokeRect(ctx, m, sampleRect(g), sampleColor, 2)
}

const TAG_FONT = '600 12px system-ui, -apple-system, sans-serif'

/** Width of a tag() label, so callers can keep it on screen. */
export function tagWidth(ctx: CanvasRenderingContext2D, text: string): number {
  ctx.font = TAG_FONT
  return ctx.measureText(text).width + 8
}

export function tag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color = '#ffffff') {
  const w = tagWidth(ctx, text)
  ctx.fillStyle = 'rgba(0,0,0,0.72)'
  ctx.fillRect(x, y - 16, w, 18)
  ctx.fillStyle = color
  ctx.fillText(text, x + 4, y - 3)
}

export function vline(ctx: CanvasRenderingContext2D, x: number, y0: number, y1: number, color: string, width = 2, dash: number[] = []) {
  ctx.setLineDash(dash)
  ctx.lineWidth = width + 2
  ctx.strokeStyle = 'rgba(0,0,0,0.6)'
  ctx.beginPath()
  ctx.moveTo(x, y0)
  ctx.lineTo(x, y1)
  ctx.stroke()
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.beginPath()
  ctx.moveTo(x, y0)
  ctx.lineTo(x, y1)
  ctx.stroke()
  ctx.setLineDash([])
}

/** Outline a polygon given in photo coordinates (e.g. a pad box tilted with the strip). */
export function strokePoly(ctx: CanvasRenderingContext2D, m: Mapper, pts: readonly { x: number; y: number }[], color: string, width: number, dash: number[] = []) {
  if (pts.length < 2) return
  const path = () => {
    ctx.beginPath()
    ctx.moveTo(m.x(pts[0].x), m.y(pts[0].y))
    for (const p of pts.slice(1)) ctx.lineTo(m.x(p.x), m.y(p.y))
    ctx.closePath()
  }
  ctx.setLineDash(dash)
  ctx.lineWidth = width + 2
  ctx.strokeStyle = 'rgba(0,0,0,0.65)'
  path()
  ctx.stroke()
  ctx.lineWidth = width
  ctx.strokeStyle = color
  path()
  ctx.stroke()
  ctx.setLineDash([])
}

/** A filled dot with a dark rim, at a photo point (radius in screen pixels). */
export function dot(ctx: CanvasRenderingContext2D, m: Mapper, p: { x: number; y: number }, r: number, color: string) {
  ctx.beginPath()
  ctx.arc(m.x(p.x), m.y(p.y), r, 0, 2 * Math.PI)
  ctx.fillStyle = color
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = 'rgba(0,0,0,0.75)'
  ctx.stroke()
}
