/**
 * Multi-select like a file browser: a click selects one photo, ⌘/Ctrl-click adds or removes one,
 * and Shift-click selects everything between the last clicked photo (the anchor) and this one,
 * in the order the photos are shown. ⌘/Ctrl-Shift-click adds that range to the selection.
 */

export interface Selection {
  ids: ReadonlySet<string>
  /** The last photo clicked without Shift, where a Shift-click range starts. */
  anchor: string | null
}

export const NO_SELECTION: Selection = { ids: new Set(), anchor: null }

export function clickSelect(
  sel: Selection,
  order: readonly string[],
  id: string,
  mods: { range: boolean; toggle: boolean },
): Selection {
  if (mods.range) {
    const a = sel.anchor === null ? -1 : order.indexOf(sel.anchor)
    const b = order.indexOf(id)
    if (a < 0 || b < 0) return { ids: new Set([id]), anchor: id }
    const range = order.slice(Math.min(a, b), Math.max(a, b) + 1)
    return { ids: new Set(mods.toggle ? [...sel.ids, ...range] : range), anchor: sel.anchor }
  }
  if (mods.toggle) {
    const ids = new Set(sel.ids)
    if (ids.has(id)) ids.delete(id)
    else ids.add(id)
    return { ids, anchor: id }
  }
  return { ids: new Set([id]), anchor: id }
}

export function selectOnly(ids: Iterable<string>): Selection {
  const set = new Set(ids)
  return { ids: set, anchor: set.values().next().value ?? null }
}

/** Drop ids that no longer exist (e.g. after photos are removed). */
export function pruneSelection(sel: Selection, existing: ReadonlySet<string>): Selection {
  if ([...sel.ids].every((id) => existing.has(id)) && (sel.anchor === null || existing.has(sel.anchor))) return sel
  return {
    ids: new Set([...sel.ids].filter((id) => existing.has(id))),
    anchor: sel.anchor !== null && existing.has(sel.anchor) ? sel.anchor : null,
  }
}
