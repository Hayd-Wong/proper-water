/**
 * Color differences between two CIELAB colors.
 *
 * ΔE*76 is the straight-line distance in L*a*b*:  ΔE = √(ΔL*² + Δa*² + Δb*²).
 * CIELAB is only roughly perceptually uniform, so CIEDE2000 (ΔE00) reweights lightness, chroma and
 * hue differences to match what people see: the same ΔE00 looks like the same difference for
 * pale, dark, saturated and grayish colors. As a rule of thumb, ΔE00 ≈ 1 is just noticeable side
 * by side and ΔE00 > 5 is obvious at a glance.
 */

import type { Vec3 } from '../lib/mat3'

export function deltaE76(p: Vec3, q: Vec3): number {
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

const DEG = Math.PI / 180
const POW25_7 = 25 ** 7

/** Hue angle in degrees, 0–360; 0 for a neutral color (a = b = 0). */
function hueDeg(b: number, aPrime: number): number {
  if (b === 0 && aPrime === 0) return 0
  const h = Math.atan2(b, aPrime) / DEG
  return h < 0 ? h + 360 : h
}

/**
 * CIEDE2000 with kL = kC = kH = 1, following Sharma, Wu & Dalal (2005), "The CIEDE2000
 * color-difference formula: implementation notes, supplementary test data, and mathematical
 * observations", Color Res. Appl. 30(1).
 *
 *   G   = ½ (1 − √(C̄⁷ / (C̄⁷ + 25⁷)))           C̄ = mean chroma of the two colors
 *   a′  = (1 + G) a,   C′ = √(a′² + b²),   h′ = atan2(b, a′)
 *   ΔL′ = L₂ − L₁,   ΔC′ = C′₂ − C′₁,   ΔH′ = 2 √(C′₁C′₂) sin(Δh′/2)
 *   S_L = 1 + 0.015 (L̄′ − 50)² / √(20 + (L̄′ − 50)²)
 *   S_C = 1 + 0.045 C̄′,   S_H = 1 + 0.015 C̄′ T
 *   T   = 1 − 0.17 cos(h̄′ − 30°) + 0.24 cos(2h̄′) + 0.32 cos(3h̄′ + 6°) − 0.20 cos(4h̄′ − 63°)
 *   R_T = −sin(2Δθ) R_C,   Δθ = 30° exp(−((h̄′ − 275°)/25°)²),   R_C = 2 √(C̄′⁷ / (C̄′⁷ + 25⁷))
 *   ΔE00 = √((ΔL′/S_L)² + (ΔC′/S_C)² + (ΔH′/S_H)² + R_T (ΔC′/S_C)(ΔH′/S_H))
 */
export function deltaE2000(lab1: Vec3, lab2: Vec3): number {
  const [L1, a1, b1] = lab1
  const [L2, a2, b2] = lab2

  const Cbar = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2
  const Cbar7 = Cbar ** 7
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + POW25_7)))
  const a1p = (1 + G) * a1
  const a2p = (1 + G) * a2
  const C1p = Math.hypot(a1p, b1)
  const C2p = Math.hypot(a2p, b2)
  const h1p = hueDeg(b1, a1p)
  const h2p = hueDeg(b2, a2p)

  const dLp = L2 - L1
  const dCp = C2p - C1p
  let dhp = 0
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p
    if (dhp > 180) dhp -= 360
    else if (dhp < -180) dhp += 360
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * DEG)

  const Lbarp = (L1 + L2) / 2
  const Cbarp = (C1p + C2p) / 2
  let hbarp: number
  if (C1p * C2p === 0) hbarp = h1p + h2p
  else if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2
  else if (h1p + h2p < 360) hbarp = (h1p + h2p + 360) / 2
  else hbarp = (h1p + h2p - 360) / 2

  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * DEG) +
    0.24 * Math.cos(2 * hbarp * DEG) +
    0.32 * Math.cos((3 * hbarp + 6) * DEG) -
    0.2 * Math.cos((4 * hbarp - 63) * DEG)
  const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2))
  const Cbarp7 = Cbarp ** 7
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + POW25_7))
  const Lm50sq = (Lbarp - 50) ** 2
  const SL = 1 + (0.015 * Lm50sq) / Math.sqrt(20 + Lm50sq)
  const SC = 1 + 0.045 * Cbarp
  const SH = 1 + 0.015 * Cbarp * T
  const RT = -Math.sin(2 * dTheta * DEG) * RC

  const l = dLp / SL
  const c = dCp / SC
  const h = dHp / SH
  return Math.sqrt(l * l + c * c + h * h + RT * c * h)
}
