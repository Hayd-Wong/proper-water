/** Every caveat a reading can carry, in the words the pages and the CSV files use. */

import type { MatchFlag } from '../match/match'

export type ReadingFlag = MatchFlag | 'uneven' | 'shots-differ'

export const FLAG_WORDS: Record<ReadingFlag, string> = {
  'off-chart': 'matches no block',
  uncertain: 'rough match',
  unresolved: 'blocks nearly alike',
  'outside-kit': "outside the kit's range",
  'chart-gap': 'uncalibrated blocks nearby',
  'chart-warning': 'chart blocks have warnings',
  clipped: 'overexposed',
  uneven: 'uneven color',
  uncorrected: 'no white reference',
  'white-plastic': 'white from the plastic',
  'shots-differ': 'repeat shots differ',
}

/**
 * Caveats about how far to trust the reading itself. Left out: where the photo's white came from
 * (the same for every pad), notes on the calibration, and being outside the kit's range (a result).
 */
export const QUALITY_FLAGS: readonly ReadingFlag[] = ['uncertain', 'unresolved', 'clipped', 'uneven', 'chart-gap', 'shots-differ', 'uncorrected']
