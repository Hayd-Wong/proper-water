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
