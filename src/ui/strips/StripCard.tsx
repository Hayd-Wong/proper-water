/** One strip photo in the grid: its thumbnail, a checkbox, and its labels at a glance. */

import { memo, type MouseEvent } from 'react'
import { SAMPLE_TYPE_NAME, needsLabels, type StripItem } from '../../strips/labels'
import { formatShortDay, formatTime } from '../../strips/time'

export interface CardClick {
  id: string
  range: boolean
  toggle: boolean
}

export const StripCard = memo(function StripCard({
  item,
  thumb,
  selected,
  conflict,
  grouped,
  onClick,
}: {
  item: StripItem
  /** Thumbnail URL. */
  thumb: string
  selected: boolean
  conflict: boolean
  /** In the grouped view the group header already says the fountain and sample type. */
  grouped: boolean
  onClick: (c: CardClick) => void
}) {
  const l = item.labels
  const missing = needsLabels(l)
  const click = (e: MouseEvent, toggle: boolean) => {
    e.preventDefault()
    e.stopPropagation()
    onClick({ id: item.id, range: e.shiftKey, toggle: toggle || e.metaKey || e.ctrlKey })
  }
  const what = missing
    ? 'Needs labels'
    : `${l.fountain} · ${SAMPLE_TYPE_NAME[l.sampleType!]}`
  const when = [l.testDay ? formatShortDay(l.testDay) : 'no day', formatTime(item.taken)].filter(Boolean).join(' · ')
  return (
    <div className={`strip-card${selected ? ' selected' : ''}${missing ? ' missing' : ''}`}>
      <button
        type="button"
        className="strip-pick"
        onClick={(e) => click(e, false)}
        aria-pressed={selected}
        title={`${item.name}${item.fileDated ? ' (time from the file date)' : ''}`}
      >
        <img src={thumb} alt="" loading="lazy" decoding="async" draggable={false} />
        <span className="strip-line">
          {(!grouped || missing) && <span className={missing ? 'needs' : ''}>{what}</span>}
          <span className="strip-num">{l.strip === null ? 'no #' : `#${l.strip}`}</span>
        </span>
        <span className="strip-when">{when}</span>
      </button>
      <span
        role="checkbox"
        aria-checked={selected}
        aria-label={`Select ${item.name}`}
        tabIndex={-1}
        className="strip-check"
        onClick={(e) => click(e, true)}
      >
        {selected ? '✓' : ''}
      </span>
      {conflict && (
        <span className="strip-conflict" title="Another photo has the same fountain, sample type, day and strip number">
          same #
        </span>
      )}
    </div>
  )
})
