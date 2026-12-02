/** Small statistics helpers. */

/** A sorted copy (typed arrays sort numerically). */
export function sortedCopy(values: ArrayLike<number>): Float64Array {
  const a = Float64Array.from(values)
  a.sort()
  return a
}

/** p-th quantile (p in 0–1) of an already sorted array, interpolating linearly between ranks. */
export function quantileSorted(sorted: ArrayLike<number>, p: number): number {
  const n = sorted.length
  if (n === 0) return NaN
  const pos = (n - 1) * Math.min(1, Math.max(0, p))
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

export function median(values: ArrayLike<number>): number {
  return quantileSorted(sortedCopy(values), 0.5)
}

export function mean(values: ArrayLike<number>): number {
  if (values.length === 0) return NaN
  let s = 0
  for (let i = 0; i < values.length; i++) s += values[i]
  return s / values.length
}

/** Sample standard deviation, s = √(Σ(xᵢ − x̄)² / (n − 1)). NaN for fewer than 2 values. */
export function sampleSd(values: ArrayLike<number>): number {
  const n = values.length
  if (n < 2) return NaN
  const m = mean(values)
  let ss = 0
  for (let i = 0; i < n; i++) ss += (values[i] - m) ** 2
  return Math.sqrt(ss / (n - 1))
}
