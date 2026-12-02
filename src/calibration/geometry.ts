/**
 * Where a chart block sits on the round bottle.
 *
 * Seen from far away (orthographic camera), a point on a cylinder of radius R at angle θ from
 * the line of sight shows up at image column x = x_c + R sin θ. So from the bottle's two edges:
 *
 *   x_c = (left + right) / 2,   R = (right − left) / 2,   θ = asin((x − x_c) / R)
 *
 * A block at θ looks narrower across the bottle by cos θ (its height doesn't change), and it
 * catches the light at a different angle. The local white correction cancels the shading, but a
 * steep block also picks up glare and blur, so blocks past ±30° get a warning.
 *
 * The camera is really at a finite distance d, so the edges you see are tangent points slightly
 * in front of the widest part; for d ≈ 15 R the error in R is under 0.3 %, which doesn't matter here.
 */

export interface BottleEdges {
  /** Image columns of the bottle's left and right silhouette edges. */
  left: number
  right: number
}

export const EDGE_WARN_DEG = 30

const DEG = Math.PI / 180

/** Angle around the bottle in degrees, + to the right of the axis. NaN if the edges are unusable. */
export function bottleTheta(x: number, e: BottleEdges): number {
  const xc = (e.left + e.right) / 2
  const R = (e.right - e.left) / 2
  if (!(R > 0)) return NaN
  const u = Math.max(-1, Math.min(1, (x - xc) / R))
  return Math.asin(u) / DEG
}

/** Image columns between which blocks are within ±maxDeg of facing the camera. */
export function flatZone(e: BottleEdges, maxDeg = EDGE_WARN_DEG): [number, number] {
  const xc = (e.left + e.right) / 2
  const half = ((e.right - e.left) / 2) * Math.sin(maxDeg * DEG)
  return [xc - half, xc + half]
}

/** Edges in left-to-right order, or null if they're too close together to use. */
export function orderedEdges(a: number, b: number): BottleEdges | null {
  const left = Math.min(a, b)
  const right = Math.max(a, b)
  return right - left >= 10 ? { left, right } : null
}
