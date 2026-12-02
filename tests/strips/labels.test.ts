import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FOUNTAINS,
  MIXED,
  UNLABELED_KEY,
  emptyLabels,
  fountainCodeError,
  fountainTitle,
  groupStrips,
  needsLabels,
  nextFountainCode,
  numberStrips,
  sharedField,
  stripConflicts,
  type Fountain,
  type SampleType,
  type StripItem,
} from '../../src/strips/labels'

function item(
  id: string,
  taken: string,
  fountain: string | null,
  sampleType: SampleType | null,
  testDay: string | null = '2026-11-18',
  strip: number | null = null,
): StripItem {
  return { id, name: `IMG_${id}.jpg`, taken, labels: { id, fountain, sampleType, testDay, strip } }
}

const FOUNTAINS: Fountain[] = [
  { code: 'F1', building: 'Snell Library', note: '' },
  { code: 'F2', building: '', note: '' },
]

describe('fountain list', () => {
  it('starts with F1 to F6 and suggests the next code', () => {
    expect(DEFAULT_FOUNTAINS.map((f) => f.code)).toEqual(['F1', 'F2', 'F3', 'F4', 'F5', 'F6'])
    expect(nextFountainCode(DEFAULT_FOUNTAINS)).toBe('F7')
    expect(nextFountainCode([{ code: 'F9', building: '', note: '' }, { code: 'Lab', building: '', note: '' }])).toBe('F10')
    expect(nextFountainCode([])).toBe('F1')
  })

  it('checks codes: present, short and unique', () => {
    expect(fountainCodeError('  ', FOUNTAINS)).toMatch(/code/)
    expect(fountainCodeError('F1', FOUNTAINS)).toMatch(/already/)
    expect(fountainCodeError('F1', FOUNTAINS, 'F1')).toBeNull()
    expect(fountainCodeError('F3', FOUNTAINS)).toBeNull()
    expect(fountainCodeError('X'.repeat(13), FOUNTAINS)).toMatch(/12/)
  })

  it('titles a fountain with its building when it has one', () => {
    expect(fountainTitle('F1', FOUNTAINS)).toBe('F1 · Snell Library')
    expect(fountainTitle('F2', FOUNTAINS)).toBe('F2')
    expect(fountainTitle('F9', FOUNTAINS)).toBe('F9')
  })
})

describe('labels', () => {
  it('needs a fountain, a sample type and a day to be grouped (the strip number is optional)', () => {
    expect(needsLabels(emptyLabels('a', '2026-11-18'))).toBe(true)
    expect(needsLabels({ ...emptyLabels('a', '2026-11-18'), fountain: 'F1', sampleType: 'flush' })).toBe(false)
    expect(needsLabels({ ...emptyLabels('a', null), fountain: 'F1', sampleType: 'flush' })).toBe(true)
  })

  it('reports a shared value, or MIXED when the selection differs', () => {
    const ls = [item('a', 't1', 'F1', 'flush').labels, item('b', 't2', 'F1', 'first-draw').labels]
    expect(sharedField(ls, 'fountain')).toBe('F1')
    expect(sharedField(ls, 'sampleType')).toBe(MIXED)
    expect(sharedField(ls, 'strip')).toBeNull()
    expect(sharedField([], 'fountain')).toBe(MIXED)
  })
})

describe('groupStrips', () => {
  const items = [
    item('u1', '2026-11-18T09:05:00', null, null),
    item('a', '2026-11-18T09:10:00', 'F2', 'first-draw', '2026-11-18', 2),
    item('b', '2026-11-18T09:00:00', 'F2', 'first-draw', '2026-11-18', 1),
    item('c', '2026-11-25T09:00:00', 'F2', 'first-draw', '2026-11-25', 1),
    item('d', '2026-11-18T10:00:00', 'F1', 'flush'),
    item('e', '2026-11-18T08:00:00', 'F1', 'first-draw'),
    item('x', '2026-11-18T08:30:00', 'X9', 'flush'),
    item('u2', '2026-11-18T08:00:00', 'F1', null),
  ]

  it('puts photos needing labels first, then fountains in list order, first-draw before flush', () => {
    const g = groupStrips(items, FOUNTAINS, { byDay: false })
    expect(g.map((x) => x.key)).toEqual([UNLABELED_KEY, 'F1|first-draw|', 'F1|flush|', 'F2|first-draw|', 'X9|flush|'])
    expect(g[0].items.map((i) => i.id)).toEqual(['u2', 'u1'])
    // Within a group: by day, then strip number, then time.
    expect(g[3].items.map((i) => i.id)).toEqual(['b', 'a', 'c'])
  })

  it('can split each group by day', () => {
    const g = groupStrips(items, FOUNTAINS, { byDay: true })
    const f2 = g.filter((x) => x.fountain === 'F2')
    expect(f2.map((x) => x.testDay)).toEqual(['2026-11-18', '2026-11-25'])
    expect(f2[0].items.map((i) => i.id)).toEqual(['b', 'a'])
  })
})

describe('stripConflicts', () => {
  it('flags photos with the same fountain, sample, day and strip number', () => {
    const ls = [
      item('a', 't', 'F1', 'flush', '2026-11-18', 1).labels,
      item('b', 't', 'F1', 'flush', '2026-11-18', 1).labels,
      item('c', 't', 'F1', 'flush', '2026-11-25', 1).labels,
      item('d', 't', 'F1', 'first-draw', '2026-11-18', 1).labels,
      item('e', 't', 'F1', 'flush', '2026-11-18', null).labels,
      item('f', 't', 'F1', 'flush', '2026-11-18', null).labels,
    ]
    expect([...stripConflicts(ls)].sort()).toEqual(['a', 'b'])
  })
})

describe('numberStrips', () => {
  const all = [
    item('old1', '2026-11-18T08:00:00', 'F3', 'flush', '2026-11-18', 1),
    item('old2', '2026-11-18T08:05:00', 'F3', 'flush', '2026-11-18', 2),
    item('n2', '2026-11-18T09:10:00', 'F3', 'flush'),
    item('n1', '2026-11-18T09:00:00', 'F3', 'flush'),
    item('m1', '2026-11-18T09:20:00', 'F4', 'flush'),
    item('m2', '2026-11-18T09:30:00', 'F4', 'flush'),
  ]
  const pick = (...ids: string[]) => all.filter((i) => ids.includes(i.id))

  it('numbers by time taken, after the numbers a group already uses', () => {
    expect(Object.fromEntries(numberStrips(pick('n1', 'n2'), all))).toEqual({ n1: 3, n2: 4 })
  })

  it('numbers each fountain-sample-day group separately', () => {
    expect(Object.fromEntries(numberStrips(pick('n1', 'n2', 'm1', 'm2'), all))).toEqual({ n1: 3, n2: 4, m1: 1, m2: 2 })
  })

  it('renumbers from 1 when the whole group is selected', () => {
    expect(Object.fromEntries(numberStrips(pick('old1', 'old2', 'n1', 'n2'), all))).toEqual({ old1: 1, old2: 2, n1: 3, n2: 4 })
  })
})
