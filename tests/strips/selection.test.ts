import { describe, expect, it } from 'vitest'
import { NO_SELECTION, clickSelect, pruneSelection, selectOnly, type Selection } from '../../src/strips/selection'

const order = ['a', 'b', 'c', 'd', 'e']
const plain = { range: false, toggle: false }
const toggle = { range: false, toggle: true }
const range = { range: true, toggle: false }
const ids = (s: Selection) => [...s.ids].sort()

describe('multi-select', () => {
  it('a plain click selects just that photo and sets the anchor', () => {
    const s = clickSelect(selectOnly(['a', 'b']), order, 'c', plain)
    expect(ids(s)).toEqual(['c'])
    expect(s.anchor).toBe('c')
  })

  it('⌘/Ctrl-click adds or removes one photo', () => {
    let s = clickSelect(NO_SELECTION, order, 'b', plain)
    s = clickSelect(s, order, 'd', toggle)
    expect(ids(s)).toEqual(['b', 'd'])
    s = clickSelect(s, order, 'b', toggle)
    expect(ids(s)).toEqual(['d'])
    expect(s.anchor).toBe('b')
  })

  it('Shift-click selects the range from the anchor, in either direction', () => {
    let s = clickSelect(NO_SELECTION, order, 'b', plain)
    s = clickSelect(s, order, 'd', range)
    expect(ids(s)).toEqual(['b', 'c', 'd'])
    s = clickSelect(s, order, 'a', range)
    expect(ids(s)).toEqual(['a', 'b'])
    expect(s.anchor).toBe('b')
  })

  it('⌘/Ctrl-Shift-click adds the range to what is selected', () => {
    let s = clickSelect(NO_SELECTION, order, 'a', plain)
    s = clickSelect(s, order, 'd', toggle)
    s = clickSelect(s, order, 'e', { range: true, toggle: true })
    expect(ids(s)).toEqual(['a', 'd', 'e'])
  })

  it('a Shift-click with no usable anchor selects just that photo', () => {
    expect(ids(clickSelect(NO_SELECTION, order, 'c', range))).toEqual(['c'])
    expect(ids(clickSelect({ ids: new Set(['zz']), anchor: 'zz' }, order, 'c', range))).toEqual(['c'])
  })

  it('drops removed photos from the selection', () => {
    const s = clickSelect(clickSelect(NO_SELECTION, order, 'b', plain), order, 'd', range)
    const pruned = pruneSelection(s, new Set(['a', 'c', 'd']))
    expect(ids(pruned)).toEqual(['c', 'd'])
    expect(pruned.anchor).toBeNull()
    expect(pruneSelection(s, new Set(order))).toBe(s)
  })
})
