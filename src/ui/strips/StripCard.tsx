/** One strip photo in the grid: its thumbnail, a checkbox, and its labels at a glance. */

import { memo, type MouseEvent } from 'react'
import { SAMPLE_TYPE_NAME, needsLabels, type StripItem } from '../../strips/labels'
import { formatShortDay, formatTime } from '../../strips/time'

export interface CardClick {
  id: string
  range: boolean
  toggle: boolean
}

/** Pads found and fine, worth a look, or not looked for yet. */
export type PadStatus = 'ok' | 'check' | 'none'

export const StripCard = memo(function StripCard({
  item,
  thumb,
  selected,
  conflict,
  shots,
  pads,
  grouped,
  noPhoto = false,
  onClick,
  onOpen,
}: {
  item: StripItem
  /** Thumbnail URL. */
  thumb: string
  selected: boolean
  conflict: boolean
  /** How many photos show this photo's strip. */
  shots: number
  pads: PadStatus
  /** In the grouped view the group header already says the fountain and sample type. */
  grouped: boolean
  /** Only the thumbnail is here (the strip came from a project file). */
  noPhoto?: boolean
  onClick: (c: CardClick) => void
  /** Open the pad editor (double-click). */
  onOpen: (id: string) => void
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
        onDoubleClick={() => onOpen(item.id)}
        aria-pressed={selected}
        title={`${item.name}${item.fileDated ? ' (time from the file date)' : ''}`}
      >
        <img src={thumb} alt="" loading="lazy" decoding="async" draggable={false} />
        <span className="strip-line">
          {(!grouped || missing) && <span className={missing ? 'needs' : ''}>{what}</span>}
          <span className="strip-num">{l.strip === null ? 'no #' : `#${l.strip}`}</span>
        </span>
        <span className="strip-when">{when}</span>
        {pads !== 'none' && <span className={`strip-pads ${pads}`}>{pads === 'ok' ? 'pads ✓' : 'check pads'}</span>}
        {noPhoto && (
          <span className="strip-nophoto" title="From a project file: thumbnail only. Add the original photo here to see it full size.">
            thumbnail only
          </span>
        )}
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
      {conflict ? (
        <span className="strip-badge conflict" title="Another photo has this fountain, sample, day and strip number but wasn't taken with it">
          same #
        </span>
      ) : shots > 1 ? (
        <span className="strip-badge" title={`${shots} photos of this strip, taken together; the Results tab averages them into one reading`}>
          {shots} shots
        </span>
      ) : null}
    </div>
  )
})
