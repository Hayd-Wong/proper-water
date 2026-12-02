/** Every chart row with its sampled swatches, neighbor ΔE00 and kit range. Click a block to select it. */

import { Fragment, memo } from 'react'
import { CHART, valueLabel, type ChartRowDef } from '../../chart/definition'
import { inKitRange, neighborDeltas, type BlockRef } from '../../calibration/calibration'
import type { Calibration, CalRow, KitRange } from '../../calibration/types'
import { SHORT_WARNING } from '../../calibration/warnings'
import { labToCss } from '../../color/spaces'

/** Neighbors closer than these ΔE00 values will be hard (amber) or very hard (red) to tell apart. */
export const DELTA_TIGHT = 5
export const DELTA_SAME = 2.5

function DeltaTag({ d }: { d: number | null }) {
  const cls = d === null ? '' : d < DELTA_SAME ? ' same' : d < DELTA_TIGHT ? ' tight' : ''
  return (
    <span className={`delta${cls}`} title="ΔE00 between these neighboring blocks">
      {d === null ? '·' : d.toFixed(1)}
    </span>
  )
}

function KitRangePicker({ row, def, onChange }: { row: CalRow; def: ChartRowDef; onChange: (r: KitRange | null) => void }) {
  const min = row.kitRange?.min
  const max = row.kitRange?.max
  return (
    <div className="kit-range">
      <span className="muted">Kit range</span>
      <select
        aria-label={`${row.name} kit range from`}
        value={min === undefined ? '' : String(min)}
        onChange={(e) => {
          if (e.target.value === '') return onChange(null)
          const lo = Number(e.target.value)
          onChange({ min: lo, max: max !== undefined && max >= lo ? max : lo })
        }}
      >
        <option value="">none</option>
        {row.values.map((v, i) => (
          <option key={i} value={String(v)}>
            {valueLabel(def, i)}
          </option>
        ))}
      </select>
      <span className="muted">to</span>
      <select
        aria-label={`${row.name} kit range to`}
        disabled={min === undefined}
        value={max === undefined ? '' : String(max)}
        onChange={(e) => min !== undefined && onChange({ min, max: Number(e.target.value) })}
      >
        {min === undefined && <option value="">–</option>}
        {row.values.map((v, i) =>
          min === undefined || v >= min ? (
            <option key={i} value={String(v)}>
              {valueLabel(def, i)}
            </option>
          ) : null,
        )}
      </select>
    </div>
  )
}

export const ChartGrid = memo(function ChartGrid({
  cal,
  selected,
  onSelect,
  onKitRange,
}: {
  cal: Calibration
  selected: BlockRef
  onSelect: (ref: BlockRef) => void
  onKitRange: (row: number, range: KitRange | null) => void
}) {
  return (
    <div className="cal-grid">
      {cal.rows.map((row, r) => {
        const def = CHART[r]
        const deltas = neighborDeltas(row)
        const done = row.blocks.filter(Boolean).length
        return (
          <div className="cal-row" key={row.key}>
            <div className="cal-row-head">
              <strong>{row.name}</strong>
              <span className="muted">
                {row.unit ? `${row.unit} · ` : ''}
                {done}/{row.blocks.length}
              </span>
            </div>
            <div className="cal-chips">
              {row.values.map((v, i) => {
                const s = row.blocks[i]
                const isSel = selected.row === r && selected.index === i
                const title = s
                  ? `${valueLabel(def, i)}: L* ${s.lab[0].toFixed(1)}, a* ${s.lab[1].toFixed(1)}, b* ${s.lab[2].toFixed(1)}${
                      s.warnings.length ? ` (${s.warnings.map((w) => SHORT_WARNING[w]).join(', ')})` : ''
                    }`
                  : `${valueLabel(def, i)}: not sampled`
                return (
                  <Fragment key={i}>
                    {i > 0 && <DeltaTag d={deltas[i - 1]} />}
                    <button
                      type="button"
                      className={`chip${isSel ? ' selected' : ''}${inKitRange(row, v) ? ' in-range' : ''}`}
                      onClick={() => onSelect({ row: r, index: i })}
                      title={title}
                      aria-pressed={isSel}
                    >
                      <span className={`swatch${s ? '' : ' empty'}`} style={s ? { background: labToCss(s.lab) } : undefined} />
                      <span className="chip-label">{valueLabel(def, i)}</span>
                      {s && s.warnings.length > 0 && (
                        <span className="warn-dot" aria-label="has warnings">
                          !
                        </span>
                      )}
                    </button>
                  </Fragment>
                )
              })}
            </div>
            <KitRangePicker row={row} def={def} onChange={(range) => onKitRange(r, range)} />
          </div>
        )
      })}
    </div>
  )
})
