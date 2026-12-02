/**
 * Labels for strip photos: which fountain, which sample, which day, which strip.
 *
 * Each fountain is in one building, so the building lives on the fountain list (F1–F6 to start)
 * and every photo of that fountain picks it up. A photo needs a fountain, a sample type and a
 * test day to be grouped; the strip number tells strips of the same group apart.
 */

export type SampleType = 'first-draw' | 'flush'
export const SAMPLE_TYPES: readonly SampleType[] = ['first-draw', 'flush']
export const SAMPLE_TYPE_NAME: Record<SampleType, string> = { 'first-draw': 'First-draw', flush: 'Flush' }

export interface StripLabels {
  /** The photo's id (the SHA-256 of its file). */
  id: string
  /** Fountain code, e.g. "F3". */
  fountain: string | null
  sampleType: SampleType | null
  /** Test day, "YYYY-MM-DD". Starts out as the day the photo was taken. */
  testDay: string | null
  /** Strip number within its fountain, sample type and day. */
  strip: number | null
}

export type LabelPatch = Partial<Omit<StripLabels, 'id'>>

export function emptyLabels(id: string, testDay: string | null = null): StripLabels {
  return { id, fountain: null, sampleType: null, testDay, strip: null }
}

export interface Fountain {
  /** Short code used on the data sheet, e.g. "F1". */
  code: string
  building: string
  /** Where in the building, e.g. "2nd floor, by the elevators". */
  note: string
}

export const DEFAULT_FOUNTAINS: readonly Fountain[] = [1, 2, 3, 4, 5, 6].map((n) => ({ code: `F${n}`, building: '', note: '' }))

export const MAX_CODE_LENGTH = 12

/** What's wrong with a new or changed fountain code, or null if it's fine. */
export function fountainCodeError(code: string, list: readonly Fountain[], current?: string): string | null {
  const c = code.trim()
  if (!c) return 'Give the fountain a code, like F7.'
  if (c.length > MAX_CODE_LENGTH) return `Keep the code to ${MAX_CODE_LENGTH} characters or fewer.`
  if (list.some((f) => f.code === c && f.code !== current)) return `There's already a fountain ${c}.`
  return null
}

/** Code for a new fountain: one past the highest "F" number in the list. */
export function nextFountainCode(list: readonly Fountain[]): string {
  const used = list.map((f) => f.code.match(/^F(\d+)$/)).map((m) => (m ? Number(m[1]) : 0))
  return `F${Math.max(0, ...used) + 1}`
}

/** "F3 · Curry Student Center", or just "F3" while its building is blank. */
export function fountainTitle(code: string, list: readonly Fountain[]): string {
  const b = list.find((f) => f.code === code)?.building.trim()
  return b ? `${code} · ${b}` : code
}

/** Missing what it needs to be grouped: a fountain, a sample type and a test day. */
export function needsLabels(l: StripLabels): boolean {
  return !l.fountain || !l.sampleType || !l.testDay
}

/** Marks a field whose value differs across the selected photos. */
export const MIXED: unique symbol = Symbol('mixed')
export type Shared<T> = T | typeof MIXED

/** The value all `labels` share for `key`, or MIXED. */
export function sharedField<K extends keyof LabelPatch>(labels: readonly StripLabels[], key: K): Shared<StripLabels[K]> {
  if (labels.length === 0) return MIXED
  const first = labels[0][key]
  return labels.every((l) => l[key] === first) ? first : MIXED
}

/** One strip photo, as the grouping and numbering see it. */
export interface StripItem {
  id: string
  name: string
  /** Local capture time "YYYY-MM-DDTHH:MM:SS", for ordering. */
  taken: string
  /** The photo has no capture time inside, so `taken` is the file's date. */
  fileDated?: boolean
  labels: StripLabels
}

export function byTaken(a: StripItem, b: StripItem): number {
  return a.taken.localeCompare(b.taken) || a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id)
}

const cmpNullsLast = (a: number | string | null, b: number | string | null): number =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1

/** Day, then strip number, then capture time. */
function byDayStrip(a: StripItem, b: StripItem): number {
  return cmpNullsLast(a.labels.testDay, b.labels.testDay) || cmpNullsLast(a.labels.strip, b.labels.strip) || byTaken(a, b)
}

export interface StripGroup {
  key: string
  /** The photos still missing a fountain, sample type or day. */
  unlabeled: boolean
  fountain: string | null
  sampleType: SampleType | null
  /** Set when the view is split by day. */
  testDay: string | null
  items: StripItem[]
}

export const UNLABELED_KEY = 'unlabeled'

/**
 * Photos grouped by fountain (in fountain-list order) and sample type, optionally split by day.
 * Photos that still need labels come first, in the order they were taken.
 */
export function groupStrips(items: readonly StripItem[], fountains: readonly Fountain[], opts: { byDay: boolean }): StripGroup[] {
  const order = new Map(fountains.map((f, i) => [f.code, i]))
  const unlabeled: StripItem[] = []
  const groups = new Map<string, StripGroup>()
  for (const it of items) {
    const l = it.labels
    if (needsLabels(l)) {
      unlabeled.push(it)
      continue
    }
    const testDay = opts.byDay ? l.testDay : null
    const key = `${l.fountain}|${l.sampleType}|${testDay ?? ''}`
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { key, unlabeled: false, fountain: l.fountain, sampleType: l.sampleType, testDay, items: [] }))
    g.items.push(it)
  }
  const rank = (code: string | null) => (code === null ? Infinity : (order.get(code) ?? fountains.length))
  const sorted = [...groups.values()].sort(
    (a, b) =>
      rank(a.fountain) - rank(b.fountain) ||
      (a.fountain ?? '').localeCompare(b.fountain ?? '', undefined, { numeric: true }) ||
      SAMPLE_TYPES.indexOf(a.sampleType!) - SAMPLE_TYPES.indexOf(b.sampleType!) ||
      cmpNullsLast(a.testDay, b.testDay),
  )
  for (const g of sorted) g.items.sort(byDayStrip)
  unlabeled.sort(byTaken)
  const head: StripGroup[] = unlabeled.length
    ? [{ key: UNLABELED_KEY, unlabeled: true, fountain: null, sampleType: null, testDay: null, items: unlabeled }]
    : []
  return [...head, ...sorted]
}

/** Photos that share fountain, sample type, day and strip number with another photo: likely a labeling slip. */
export function stripConflicts(labels: Iterable<StripLabels>): Set<string> {
  const byKey = new Map<string, string[]>()
  for (const l of labels) {
    if (!l.fountain || !l.sampleType || !l.testDay || l.strip === null) continue
    const k = `${l.fountain}|${l.sampleType}|${l.testDay}|${l.strip}`
    const ids = byKey.get(k)
    if (ids) ids.push(l.id)
    else byKey.set(k, [l.id])
  }
  const out = new Set<string>()
  for (const ids of byKey.values()) if (ids.length > 1) ids.forEach((id) => out.add(id))
  return out
}

/**
 * Strip numbers for the selected photos, in the order they were taken, counted separately for
 * each fountain, sample type and day. Each group carries on after the highest number its
 * unselected photos already use, so adding photos to a group doesn't start over at 1.
 */
export function numberStrips(selected: readonly StripItem[], all: readonly StripItem[]): Map<string, number> {
  const chosen = new Set(selected.map((i) => i.id))
  const groupOf = (l: StripLabels) => `${l.fountain ?? ''}|${l.sampleType ?? ''}|${l.testDay ?? ''}`
  const last = new Map<string, number>()
  for (const it of all) {
    if (chosen.has(it.id) || it.labels.strip === null) continue
    const g = groupOf(it.labels)
    last.set(g, Math.max(last.get(g) ?? 0, it.labels.strip))
  }
  const out = new Map<string, number>()
  for (const it of [...selected].sort(byTaken)) {
    const g = groupOf(it.labels)
    const n = (last.get(g) ?? 0) + 1
    last.set(g, n)
    out.set(it.id, n)
  }
  return out
}
