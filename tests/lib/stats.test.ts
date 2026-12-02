import { describe, expect, it } from 'vitest'
import { mean, median, quantileSorted, sampleSd, sortedCopy } from '../../src/lib/stats'

describe('stats', () => {
  it('sorts numerically and interpolates quantiles', () => {
    const s = sortedCopy([10, 2, 33, 4])
    expect(Array.from(s)).toEqual([2, 4, 10, 33])
    expect(quantileSorted(s, 0)).toBe(2)
    expect(quantileSorted(s, 1)).toBe(33)
    expect(quantileSorted(s, 0.5)).toBe(7)
    expect(median([5, 1, 3])).toBe(3)
  })

  it('computes the mean and the n − 1 standard deviation', () => {
    expect(mean([2, 4, 4, 4, 5, 5, 7, 9])).toBe(5)
    // population SD of that set is 2; sample SD is 2·√(8/7)
    expect(sampleSd([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2 * Math.sqrt(8 / 7), 12)
    expect(sampleSd([1])).toBeNaN()
  })
})
