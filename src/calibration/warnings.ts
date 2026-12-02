/** Plain-language text for block warnings. */

import { LIMITS } from './sample'
import type { BlockSample, BlockWarning } from './types'

const pct = (f: number) => `${Math.round(f * 100)}%`

export function warningText(code: BlockWarning, s: BlockSample): string {
  switch (code) {
    case 'edge':
      return `Near the curved edge (θ = ${Math.abs(s.theta ?? 0).toFixed(0)}°, limit ${LIMITS.edgeDeg}°). If another photo shows this block closer to the middle, sample it there.`
    case 'no-edges':
      return "The bottle's edges aren't set on this photo, so the curve can't be checked."
    case 'uneven':
      return `Uneven block (spread ΔE ${s.spread.toFixed(1)}): text, an outline or glare may be inside the sample. Try a cleaner spot.`
    case 'clipped':
      return `${pct(s.clipped)} of the pixels have a channel at 0 or 255, so the true color is partly lost.`
    case 'white-few':
      return 'Too little white label above and below the block to correct with.'
    case 'white-uneven':
      return `The white around the block is uneven (ΔE ${s.whiteSpread.toFixed(1)} across it), so the correction is less certain. Check the click is centred and the block size matches.`
    case 'white-dark':
      return 'The white reference came out darker than the block, so it probably hit text or shadow. Check the block size.'
    case 'gamut-fallback':
      return "This is a Display P3 photo, but this browser can only read it as sRGB, so saturated colors may clip. Chrome and Safari read P3."
  }
}

export const SHORT_WARNING: Record<BlockWarning, string> = {
  edge: 'curved edge',
  'no-edges': 'no bottle edges',
  uneven: 'uneven',
  clipped: 'clipped',
  'white-few': 'little white',
  'white-uneven': 'uneven white',
  'white-dark': 'white too dark',
  'gamut-fallback': 'read as sRGB',
}
