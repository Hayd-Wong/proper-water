/** Details of the selected block's sample. */

import { CHART, blockName } from '../../chart/definition'
import type { BlockRef } from '../../calibration/calibration'
import type { Calibration } from '../../calibration/types'
import { warningText } from '../../calibration/warnings'
import { linearToLab, type Vec3 } from '../../color/spaces'
import { Swatch } from '../components'

const lab3 = (v: Vec3) => v.map((x) => x.toFixed(1)).join(', ')

export function SampleDetails({
  cal,
  sel,
  canShow,
  onShow,
  onClear,
}: {
  cal: Calibration
  sel: BlockRef
  canShow: boolean
  onShow: () => void
  onClear: () => void
}) {
  const def = CHART[sel.row]
  const s = cal.rows[sel.row].blocks[sel.index]
  return (
    <div className="details">
      <div className="muted small">Selected block</div>
      <h2>{blockName(def, sel.index)}</h2>
      {!s ? (
        <p className="muted">Not sampled yet. Click the middle of this block on a photo.</p>
      ) : (
        <>
          <div className="swatch-row">
            <figure>
              <Swatch lab={s.lab} size={52} />
              <figcaption>Corrected</figcaption>
            </figure>
            <figure>
              <Swatch lab={s.labRaw} size={52} />
              <figcaption>As shot</figcaption>
            </figure>
            <figure>
              <Swatch lab={linearToLab(s.white, s.space)} size={52} />
              <figcaption>Label white</figcaption>
            </figure>
          </div>
          <dl className="kv">
            <dt>L* a* b*</dt>
            <dd>{lab3(s.lab)}</dd>
            <dt>As shot</dt>
            <dd>{lab3(s.labRaw)}</dd>
            <dt>Angle θ</dt>
            <dd>{s.theta === null ? 'edges not set' : `${s.theta.toFixed(0)}°`}</dd>
            <dt>Pixels</dt>
            <dd>
              {s.kept} of {s.pixels} kept
            </dd>
            <dt>Spread</dt>
            <dd>ΔE {s.spread.toFixed(1)}</dd>
            <dt>Clipped</dt>
            <dd>{Math.round(s.clipped * 100)}%</dd>
            <dt>White</dt>
            <dd>
              {s.whitePixels} px, unevenness ΔE {s.whiteSpread.toFixed(1)}
              {s.whiteFrom && s.whiteFrom !== 'both' ? ` (${s.whiteFrom} only: the other side has printing in it)` : ''}
            </dd>
            <dt>Read as</dt>
            <dd>{s.space === 'display-p3' ? 'Display P3' : 'sRGB'}</dd>
            <dt>Photo</dt>
            <dd className="ellipsis" title={s.photoName}>
              {s.photoName}
            </dd>
          </dl>
          {s.warnings.length > 0 && (
            <ul className="warnings">
              {s.warnings.map((w) => (
                <li key={w}>{warningText(w, s)}</li>
              ))}
            </ul>
          )}
          <div className="button-row">
            <button type="button" className="small" onClick={onShow} disabled={!canShow}>
              Show on photo
            </button>
            <button type="button" className="small danger" onClick={onClear}>
              Clear sample
            </button>
          </div>
        </>
      )}
    </div>
  )
}
