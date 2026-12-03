/** The label editor for the selected strip photos. Every change applies to all of them at once. */

import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { labelPhotos, resetTestDays, setStripNumbers } from '../../db/appdb'
import type { PhotoRow } from '../../db/db'
import {
  MIXED,
  SAMPLE_TYPES,
  SAMPLE_TYPE_NAME,
  numberStrips,
  sharedField,
  type Fountain,
  type LabelPatch,
  type StripItem,
} from '../../strips/labels'
import { formatDay, formatTime } from '../../strips/time'
import { usePhotoUrl } from '../hooks'
import { thumbUrl } from '../thumbs'

const MIXED_OPTION = '__mixed__'

/** Jump to a fountain's building box in the fountain list. */
export function focusFountainBuilding(code: string) {
  const el = document.querySelector<HTMLInputElement>(`[data-fountain-building="${CSS.escape(code)}"]`)
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el?.focus({ preventScroll: true })
}

function StripNumberInput({ value, onCommit }: { value: number | null; onCommit: (n: number | null) => void }) {
  const [draft, setDraft] = useState(value === null ? '' : String(value))
  useEffect(() => setDraft(value === null ? '' : String(value)), [value])
  const commit = () => {
    const t = draft.trim()
    const n = t === '' ? null : Math.round(Number(t))
    if (n !== null && (!Number.isFinite(n) || n < 1)) return setDraft(value === null ? '' : String(value))
    if (n !== value) onCommit(n)
  }
  return (
    <input
      type="number"
      className="narrow"
      min={1}
      step={1}
      value={draft}
      aria-label="Strip number"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}

export function LabelPanel({
  selected,
  all,
  fountains,
  preview,
  conflicts,
  onClear,
  onRemove,
}: {
  selected: readonly StripItem[]
  all: readonly StripItem[]
  fountains: readonly Fountain[]
  preview: PhotoRow | undefined
  conflicts: ReadonlySet<string>
  onClear: () => void
  onRemove: () => void
}) {
  const previewUrl = usePhotoUrl(preview)
  const n = selected.length
  if (n === 0) {
    return (
      <aside className="card side label-panel" id="label-panel">
        <h2>Labels</h2>
        <p className="muted">
          Select photos to label them: click one, Shift-click to select a range, ⌘/Ctrl-click to add or remove one, or use the
          checkboxes. ⌘/Ctrl-A selects every photo shown.
        </p>
      </aside>
    )
  }

  const ids = selected.map((i) => i.id)
  const labels = selected.map((i) => i.labels)
  const apply = (patch: LabelPatch) => void labelPhotos(ids, patch)
  const fountain = sharedField(labels, 'fountain')
  const sampleType = sharedField(labels, 'sampleType')
  const testDay = sharedField(labels, 'testDay')
  const strip = sharedField(labels, 'strip')
  const days = [...new Set(labels.map((l) => l.testDay).filter((d): d is string => !!d))].sort()
  const fileDated = selected.filter((i) => i.fileDated).length
  const inConflict = selected.filter((i) => conflicts.has(i.id)).length
  const building = typeof fountain === 'string' ? fountains.find((f) => f.code === fountain)?.building.trim() : undefined
  const unknownFountain = typeof fountain === 'string' && !fountains.some((f) => f.code === fountain)

  return (
    <aside className="card side label-panel" id="label-panel">
      <div className="card-head">
        <h2>
          {n} photo{n === 1 ? '' : 's'} selected
        </h2>
        <button type="button" className="small" onClick={onClear}>
          Clear
        </button>
      </div>

      {preview && (
        <figure className="strip-preview">
          <img src={previewUrl ?? thumbUrl(preview)} alt={preview.name} decoding="async" />
          <figcaption>
            <span className="ellipsis" title={preview.name}>
              {preview.name}
            </span>
            <span className="muted small">
              {preview.taken
                ? `Taken ${formatDay(preview.taken.local.slice(0, 10))}, ${formatTime(preview.taken.local)}${
                    preview.taken.source === 'file' ? ' (file date: no capture time in the photo)' : ''
                  }`
                : ''}
            </span>
            <span className="button-row">
              <Link className="button small" to={`/strips/${preview.id}`}>
                Check pads
              </Link>
              {previewUrl && (
                <a className="small" href={previewUrl} target="_blank" rel="noreferrer">
                  Open full size
                </a>
              )}
            </span>
            {!preview.blob && <span className="muted small">Thumbnail only: this strip came from a project file without its photo.</span>}
          </figcaption>
        </figure>
      )}

      <label className="field">
        Fountain
        <select
          value={fountain === MIXED ? MIXED_OPTION : (fountain ?? '')}
          onChange={(e) => e.target.value !== MIXED_OPTION && apply({ fountain: e.target.value || null })}
        >
          {fountain === MIXED && (
            <option value={MIXED_OPTION} disabled>
              Mixed
            </option>
          )}
          <option value="">Not set</option>
          {fountains.map((f) => (
            <option key={f.code} value={f.code}>
              {f.building.trim() ? `${f.code} · ${f.building.trim()}` : f.code}
            </option>
          ))}
          {unknownFountain && <option value={fountain}>{fountain} (not in the fountain list)</option>}
        </select>
      </label>
      <div className="field-line">
        <span className="muted">Building</span>
        {fountain === MIXED ? (
          <span>Mixed</span>
        ) : !fountain ? (
          <span className="muted">Pick a fountain</span>
        ) : building ? (
          <span>{building}</span>
        ) : (
          <button type="button" className="link" onClick={() => focusFountainBuilding(fountain)}>
            Add {fountain}'s building
          </button>
        )}
      </div>

      <div className="field">
        <span>Sample</span>
        <div className="segmented" role="group" aria-label="Sample type">
          {SAMPLE_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              className={sampleType === t ? 'on' : ''}
              aria-pressed={sampleType === t}
              onClick={() => apply({ sampleType: sampleType === t ? null : t })}
            >
              {SAMPLE_TYPE_NAME[t]}
            </button>
          ))}
        </div>
        {sampleType === MIXED && <span className="muted small">Mixed: pick one to set it on all {n}</span>}
      </div>

      <label className="field">
        Test day
        <input type="date" value={testDay === MIXED ? '' : (testDay ?? '')} onChange={(e) => apply({ testDay: e.target.value || null })} />
      </label>
      {testDay === MIXED && (
        <p className="muted small">
          Mixed: {days.slice(0, 3).map((d) => formatDay(d, false)).join(', ')}
          {days.length > 3 ? ` and ${days.length - 3} more` : ''}. Pick a date to set it on all {n}.
        </p>
      )}
      <div className="button-row">
        <button type="button" className="small" onClick={() => void resetTestDays(ids)}>
          Use each photo's own date
        </button>
      </div>
      {fileDated > 0 && (
        <p className="notice small">
          {fileDated === n ? (n === 1 ? 'This photo has' : 'These photos have') : `${fileDated} of these photos have`} no capture
          time inside, so the day came from the file's date. Check it.
        </p>
      )}

      <div className="field">
        <span>Strip number</span>
        {n === 1 ? (
          <StripNumberInput value={strip === MIXED ? null : strip} onCommit={(v) => apply({ strip: v })} />
        ) : (
          <span>{strip === MIXED ? 'Mixed' : strip === null ? 'Not set' : `#${strip}`}</span>
        )}
      </div>
      <div className="button-row">
        <button type="button" className="small" onClick={() => void setStripNumbers(numberStrips(selected, all))}>
          Number {n === 1 ? 'it' : 'them'} by time taken
        </button>
      </div>
      <p className="muted small">
        Numbers 1, 2, 3… in the order the photos were taken, separately for each fountain, sample and day, after any numbers
        already used there. Photos taken within 30 s of each other are shots of one strip and share its number.
      </p>
      {inConflict > 0 && (
        <p className="notice error small">
          {inConflict === 1 ? 'One of these photos shares' : `${inConflict} of these photos share`} a strip number with a photo
          of the same fountain, sample and day that wasn't taken with it.
        </p>
      )}

      <div className="button-row panel-foot">
        <button type="button" className="small danger" onClick={onRemove}>
          Remove {n} photo{n === 1 ? '' : 's'}
        </button>
      </div>
    </aside>
  )
}
