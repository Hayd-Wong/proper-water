/**
 * Steps 3 and 4: check and fix where a strip photo's 16 pads are and where the white reference
 * comes from, and see what each pad measures and reads on the calibrated chart. Every change is
 * measured again and saved right away; values follow the current calibration.
 */

import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { CHART, valueLabel, type ChartRowDef } from '../../chart/definition'
import { reconcile } from '../../calibration/calibration'
import type { CalRow } from '../../calibration/types'
import { labToCss } from '../../color/spaces'
import { db, readFountains, savePads } from '../../db/appdb'
import { CURRENT_CALIBRATION, type PadRecord } from '../../db/db'
import { MATCH_LIMITS, matchPad, type Match, type MatchFlag } from '../../match/match'
import { analyzeStrip, measurePlacement, type Placement } from '../../strips/analyze'
import { PAD_COUNT, type PadLadder, type Pt } from '../../strips/detect'
import { DEFAULT_FOUNTAINS, SAMPLE_TYPE_NAME, fountainTitle, type Fountain } from '../../strips/labels'
import type { PadReading, WhitePoint } from '../../strips/pads'
import { formatShortDay, localDateTime } from '../../strips/time'
import { Toast, errorText, useNotice } from '../components'
import { usePhotoImage } from '../hooks'
import { PadViewer, type PadViewerApi } from '../strips/PadViewer'

const START_FOUNTAINS = DEFAULT_FOUNTAINS as Fountain[]

const sameLadder = (a: PadLadder, b: PadLadder) =>
  a.first.x === b.first.x && a.first.y === b.first.y && a.last.x === b.last.x && a.last.y === b.last.y && a.size === b.size

/** Placed by hand: anything differs from what the detector found (or nothing was found). */
function handPlaced(rec: Pick<PadRecord, 'detection' | 'ladder' | 'nudges' | 'whitePoints'>): boolean {
  return !rec.detection || !sameLadder(rec.ladder, rec.detection.ladder) || rec.nudges.some(Boolean) || rec.whitePoints.length > 0
}

/** What's wrong with a pad's measurement, in a sentence. */
function padProblems(r: PadReading): string[] {
  const out: string[] = []
  if (r.warnings.includes('clipped'))
    out.push(`${Math.round(r.clipped * 100)} % of its pixels are at the end of the camera's range (overexposed), so its color is less certain.`)
  if (r.warnings.includes('uneven'))
    out.push(`Its color varies a lot (spread ΔE ${r.spread.toFixed(1)}): glare, a water drop, or the box isn't on the pad.`)
  return out
}

/** The one chip a pad's row shows: its most serious problem, first match. */
const CHIPS: { flag: MatchFlag | 'uneven'; text: string; nogo?: boolean }[] = [
  { flag: 'off-chart', text: 'no match', nogo: true },
  { flag: 'uncertain', text: 'uncertain' },
  { flag: 'unresolved', text: 'ambiguous' },
  { flag: 'clipped', text: 'clipped' },
  { flag: 'uneven', text: 'uneven' },
  { flag: 'chart-gap', text: 'chart gap' },
]

const FLAG_WORDS: Record<MatchFlag | 'uneven', string> = {
  'off-chart': 'matches no block',
  uncertain: 'rough match',
  unresolved: 'blocks nearly alike',
  'outside-kit': "outside the kit's range",
  'chart-gap': 'uncalibrated blocks nearby',
  'chart-warning': 'chart blocks have warnings',
  clipped: 'overexposed',
  uneven: 'uneven color',
  uncorrected: 'no white reference',
  'white-plastic': 'white from the plastic',
}

function padFlags(r: PadReading, m: Match | null): (MatchFlag | 'uneven')[] {
  const out: (MatchFlag | 'uneven')[] = m ? [...m.flags] : r.warnings.includes('clipped') ? ['clipped'] : []
  if (r.warnings.includes('uneven')) out.push('uneven')
  return out
}

function quality(m: Match): { text: string; tone: 'go' | 'caution' | 'nogo' } {
  if (m.deltaE > MATCH_LIMITS.offChart) return { text: 'no match', tone: 'nogo' }
  if (m.deltaE > MATCH_LIMITS.uncertain) return { text: 'rough match', tone: 'caution' }
  return { text: 'good match', tone: 'go' }
}

/** Where on the chart row the reading sits, in words. */
function chartPosition(def: ChartRowDef, m: Match): string {
  if (m.toward === null || m.t < 0.005) return `At the ${valueLabel(def, m.nearest)} block`
  const [lo, hi] = m.nearest < m.toward ? [m.nearest, m.toward] : [m.toward, m.nearest]
  const along = Math.round(100 * (m.nearest < m.toward ? m.t : 1 - m.t))
  return `Between ${valueLabel(def, lo)} and ${valueLabel(def, hi)}, ${along} % of the way`
}

function kitRangeText(def: ChartRowDef, row: CalRow): string {
  if (!row.kitRange) return 'none'
  const { min, max } = row.kitRange
  const lo = valueLabel(def, def.values.indexOf(min))
  const hi = valueLabel(def, def.values.indexOf(max))
  return `${min === max ? lo : `${lo}–${hi}`}${def.unit ? ` ${def.unit}` : ''}`
}

function matchProblems(m: Match): string[] {
  const d = m.deltaE.toFixed(1)
  const out: string[] = []
  if (m.flags.includes('off-chart'))
    out.push(`The pad looks like no block in this row (ΔE ${d}; over ${MATCH_LIMITS.offChart} counts as no match). Check the box is on the right pad, and that the pad isn't overexposed.`)
  if (m.flags.includes('uncertain')) out.push(`The pad's color is ΔE ${d} from the chart (over ${MATCH_LIMITS.uncertain}), so the value is a rough guess.`)
  if (m.flags.includes('unresolved'))
    out.push("Blocks near this value look almost alike on the chart, or a block further along matches as well, so neighboring values can't be told apart.")
  if (m.flags.includes('chart-gap')) out.push("Blocks next to this value aren't calibrated, so it was read across the gap. Sample them on the Calibrate page.")
  if (m.flags.includes('chart-warning')) out.push('The chart blocks it was read against carry calibration warnings (see the Calibrate page).')
  return out
}

function whiteSummary(readings: PadReading[], points: number): string {
  const src = readings[0]?.whiteSource ?? 'none'
  if (src === 'points') return `${points} white point${points === 1 ? '' : 's'} you clicked, blended along the strip.`
  if (src === 'paper') return 'The paper strip beside the test strip, at each pad’s height.'
  if (src === 'plastic')
    return 'The strip’s own plastic between the pads (approximate: wet plastic is a little bluer than paper). A paper strip beside the test strip, or white points you click, do better.'
  return 'None found, so the readings are uncorrected. Add a white point on something white.'
}

export function PadsPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const photo = useLiveQuery(async () => (await db.photos.get(id)) ?? null, [id])
  const rec = useLiveQuery(async () => (await db.pads.get(id)) ?? null, [id])
  const labels = useLiveQuery(async () => (await db.labels.get(id)) ?? null, [id])
  const fountains = useLiveQuery(() => readFountains(), [], START_FOUNTAINS)
  const order = useLiveQuery(
    async () =>
      (await db.photos.where('kind').equals('strip').toArray())
        .map((p) => ({ id: p.id, taken: p.taken?.local ?? localDateTime(p.lastModified), name: p.name }))
        .sort((a, b) => a.taken.localeCompare(b.taken) || a.name.localeCompare(b.name, undefined, { numeric: true }))
        .map((p) => p.id),
    [],
    [] as string[],
  )
  const calRec = useLiveQuery(async () => (await db.calibrations.get(CURRENT_CALIBRATION)) ?? null, [])
  const cal = useMemo(() => (calRec ? reconcile(calRec.cal).cal : null), [calRec])
  const { image, error: imageError } = usePhotoImage(photo ?? undefined)
  const [selected, setSelected] = useState<number | null>(null)
  const [selectedWhite, setSelectedWhite] = useState<number | null>(null)
  const [mode, setMode] = useState<'pads' | 'white'>('pads')
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useNotice()
  const viewerApi = useRef<PadViewerApi | null>(null)
  useEffect(() => {
    if (import.meta.env.DEV) Object.assign(window, { __pwPads: viewerApi })
  }, [])

  // The latest record, also updated the moment we save, so quick edits build on each other.
  const recRef = useRef<PadRecord | null>(null)
  useEffect(() => {
    recRef.current = rec ?? null
  }, [rec])
  useEffect(() => {
    setSelected(null)
    setSelectedWhite(null)
    setMode('pads')
  }, [id])

  const save = useCallback(
    async (next: Partial<Pick<PadRecord, 'ladder' | 'nudges' | 'whitePoints'>>) => {
      const cur = recRef.current
      if (!image || !photo || !cur) return
      const placement: Placement = {
        ladder: next.ladder ?? cur.ladder,
        nudges: next.nudges ?? cur.nudges,
        whitePoints: next.whitePoints ?? cur.whitePoints,
        paper: cur.detection?.paper ?? null,
      }
      try {
        const readings = measurePlacement(image, photo.sourceSpace, placement)
        const updated: PadRecord = {
          ...cur,
          ladder: placement.ladder,
          nudges: placement.nudges,
          whitePoints: placement.whitePoints,
          edited: handPlaced({ detection: cur.detection, ...placement }),
          readings,
          updatedAt: new Date().toISOString(),
        }
        recRef.current = updated
        await savePads(updated)
      } catch (e) {
        setNotice({ kind: 'error', text: errorText(e) })
      }
    },
    [image, photo, setNotice],
  )

  const detect = useCallback(async () => {
    if (!image || !photo) return
    setBusy('Finding the pads…')
    // Let the message paint before the work starts.
    await new Promise((r) => setTimeout(r, 30))
    try {
      const points = recRef.current?.whitePoints ?? []
      const a = analyzeStrip(image, photo.sourceSpace, points)
      const updated: PadRecord = {
        id: photo.id,
        ladder: a.ladder,
        nudges: [],
        whitePoints: points,
        detection: a.detection,
        edited: false,
        readings: a.readings,
        updatedAt: new Date().toISOString(),
      }
      recRef.current = updated
      await savePads(updated)
      setNotice(a.detection ? null : { kind: 'error', text: "Couldn't find the strip. Drag pad 1 and pad 16 onto the strip's first and last pads." })
    } catch (e) {
      setNotice({ kind: 'error', text: errorText(e) })
    } finally {
      setBusy(null)
    }
  }, [image, photo, setNotice])

  // Photos added before pad detection existed get detected when first opened (once).
  const triedFor = useRef<string | null>(null)
  useEffect(() => {
    if (image && photo && rec === null && triedFor.current !== photo.id) {
      triedFor.current = photo.id
      void detect()
    }
  }, [image, photo, rec, detect])

  const ladder = rec?.ladder
  const nudges = useMemo(() => rec?.nudges ?? [], [rec])
  const whitePoints = useMemo(() => rec?.whitePoints ?? [], [rec])
  const readings = useMemo(() => rec?.readings ?? [], [rec])
  // Values follow the current calibration; nothing is stored, so recalibrating updates them.
  const matches = useMemo(() => readings.map((r, k) => (cal?.rows[k] ? matchPad(r, cal.rows[k], CHART[k]) : null)), [readings, cal])
  const uncalibrated = cal ? cal.rows.filter((r) => !r.blocks.some(Boolean)).length : 0
  // No calibration, or one with nothing sampled yet (undefined while it loads: say nothing).
  const noValues = calRec === null || uncalibrated === CHART.length

  const nudgeSelected = useCallback(
    (dx: number, dy: number) => {
      const cur = recRef.current
      if (selected === null || !cur) return
      const n = Array.from({ length: PAD_COUNT }, (_, i) => cur.nudges[i] ?? null)
      const base = n[selected] ?? { x: 0, y: 0 }
      n[selected] = { x: base.x + dx, y: base.y + dy }
      void save({ nudges: n })
    },
    [selected, save],
  )

  const resetNudge = useCallback(() => {
    const cur = recRef.current
    if (selected === null || !cur) return
    const n = Array.from({ length: PAD_COUNT }, (_, i) => cur.nudges[i] ?? null)
    n[selected] = null
    void save({ nudges: n })
  }, [selected, save])

  const removeWhite = useCallback(() => {
    const cur = recRef.current
    if (selectedWhite === null || !cur) return
    void save({ whitePoints: cur.whitePoints.filter((_, i) => i !== selectedWhite) })
    setSelectedWhite(null)
  }, [selectedWhite, save])

  const flip = () => {
    const cur = recRef.current
    if (!cur) return
    const n = Array.from({ length: PAD_COUNT }, (_, i) => cur.nudges[i] ?? null).reverse()
    void save({ ladder: { ...cur.ladder, first: cur.ladder.last, last: cur.ladder.first }, nudges: n })
  }

  const resetToDetected = () => {
    const cur = recRef.current
    if (cur?.detection) void save({ ladder: cur.detection.ladder, nudges: [] })
  }

  const setPadSize = (v: number) => {
    const cur = recRef.current
    if (!cur || !Number.isFinite(v) || v < 4) return
    void save({ ladder: { ...cur.ladder, size: Math.round(v) } })
  }

  const pos = order.indexOf(id)
  const go = useCallback(
    (step: number) => {
      const next = order[pos + step]
      if (next) navigate(`/strips/${next}`)
    },
    [order, pos, navigate],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const step = e.shiftKey ? 5 : 1
      if (e.key.startsWith('Arrow') && selected === null) return
      switch (e.key) {
        case 'ArrowLeft':
          nudgeSelected(-step, 0)
          break
        case 'ArrowRight':
          nudgeSelected(step, 0)
          break
        case 'ArrowUp':
          nudgeSelected(0, -step)
          break
        case 'ArrowDown':
          nudgeSelected(0, step)
          break
        case 'Backspace':
        case 'Delete':
          if (selectedWhite !== null) removeWhite()
          else resetNudge()
          break
        case 'Escape':
          setSelected(null)
          setSelectedWhite(null)
          setMode('pads')
          break
        case 'w':
          setMode((m) => (m === 'white' ? 'pads' : 'white'))
          break
        case 'f':
          viewerApi.current?.fit()
          break
        case '[':
          go(-1)
          break
        case ']':
          go(1)
          break
        default:
          return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [nudgeSelected, removeWhite, resetNudge, selected, selectedWhite, go])

  if (photo === null) {
    return (
      <section className="card">
        <h1>Photo not found</h1>
        <p>
          It may have been removed. <Link to="/strips">Back to the strip photos</Link>
        </p>
      </section>
    )
  }

  const shortLabels = CHART.map((row, k) => `${k + 1} ${row.abbr}`)
  const warn = readings.map((r) => r.warnings.includes('clipped') || r.warnings.includes('uneven'))
  const clippedPads = readings.filter((r) => r.warnings.includes('clipped')).length
  const whiteClipped = readings.some((r) => r.warnings.includes('white-clipped'))
  const whiteUneven = readings.some((r) => r.warnings.includes('white-uneven'))
  const sel = selected !== null ? readings[selected] : undefined
  const selMatch = selected !== null ? (matches[selected] ?? null) : null
  const problems = sel ? [...(selMatch ? matchProblems(selMatch) : []), ...padProblems(sel)] : []
  const det = rec?.detection
  const labelLine = labels
    ? [
        labels.fountain ? fountainTitle(labels.fountain, fountains) : 'No fountain',
        labels.sampleType ? SAMPLE_TYPE_NAME[labels.sampleType] : 'no sample type',
        labels.testDay ? formatShortDay(labels.testDay) : 'no day',
        labels.strip === null ? 'no strip #' : `strip #${labels.strip}`,
      ].join(' · ')
    : ''

  return (
    <div className="pads-page">
      <section className="card">
        <div className="card-head">
          <div className="pads-title">
            <Link to="/strips" className="small">
              ← Strip photos
            </Link>
            <h1 className="ellipsis" title={photo?.name}>
              {photo?.name ?? 'Opening…'}
            </h1>
            <span className="muted small">{labelLine}</span>
          </div>
          <div className="button-row">
            <button type="button" className="small" onClick={() => go(-1)} disabled={pos <= 0} title="Previous photo ([)">
              ← Previous
            </button>
            <span className="muted small">
              {pos >= 0 ? `${pos + 1} of ${order.length}` : ''}
            </span>
            <button type="button" className="small" onClick={() => go(1)} disabled={pos < 0 || pos >= order.length - 1} title="Next photo (])">
              Next →
            </button>
          </div>
        </div>
      </section>

      <div className="cal-layout">
        <section className="card viewer-card">
          <div className="viewer-toolbar">
            <button type="button" className={`small${mode === 'white' ? ' primary' : ''}`} onClick={() => setMode(mode === 'white' ? 'pads' : 'white')}>
              {mode === 'white' ? 'Click something white…' : 'Add white point'}
            </button>
            <span className="spacer" />
            <button type="button" className="small" onClick={() => viewerApi.current?.zoom(0.8)} aria-label="Zoom out">
              −
            </button>
            <button type="button" className="small" onClick={() => viewerApi.current?.zoom(1.25)} aria-label="Zoom in">
              +
            </button>
            <button type="button" className="small" onClick={() => viewerApi.current?.fit()}>
              Fit
            </button>
          </div>
          {image && ladder ? (
            <PadViewer
              image={image}
              ladder={ladder}
              nudges={nudges}
              whitePoints={whitePoints}
              whiteSource={readings[0]?.whiteSource ?? 'none'}
              paper={det?.paper ?? null}
              labels={shortLabels}
              warn={warn}
              selected={selected}
              selectedWhite={selectedWhite}
              mode={mode}
              onSelect={(k) => {
                setSelected(k)
                if (k !== null) setSelectedWhite(null)
              }}
              onSelectWhite={setSelectedWhite}
              onMoveEnd={(which, p) => {
                const cur = recRef.current
                if (cur) void save({ ladder: { ...cur.ladder, [which]: p } as PadLadder })
              }}
              onNudge={(k, offset) => {
                const cur = recRef.current
                if (!cur) return
                const n = Array.from({ length: PAD_COUNT }, (_, i) => cur.nudges[i] ?? null)
                n[k] = offset
                setSelected(k)
                void save({ nudges: n })
              }}
              onAddWhite={(p: Pt) => {
                const cur = recRef.current
                if (!cur) return
                void save({ whitePoints: [...cur.whitePoints, p as WhitePoint] })
                setSelectedWhite(cur.whitePoints.length)
              }}
              apiRef={viewerApi}
            />
          ) : (
            <div className="viewer viewer-msg">{imageError ? `Couldn't open this photo: ${imageError}` : busy ?? 'Opening photo…'}</div>
          )}
          <p className="hint">
            Drag the round handle on pad 1 or pad 16 to move that end of the ladder; drag any other part of a pad to nudge just that
            pad, or select it and use the arrow keys (Shift: 5 px). Backspace undoes a nudge or removes the selected white point.
            W adds white points, F fits, [ and ] go to the previous or next photo.
          </p>
        </section>

        <aside className="card side pad-panel">
          <div className="card-head">
            <h2>Pads</h2>
            {busy && <span className="muted small">{busy}</span>}
          </div>
          <p className="small">
            {det
              ? `Found automatically: ${Math.round(det.fit * (PAD_COUNT - 1))} of ${PAD_COUNT - 1} shadow lines under the pads line up.`
              : rec
                ? 'No strip found automatically: drag pad 1 and pad 16 onto the strip’s first and last pads.'
                : ''}
            {det && det.fit < 0.6 ? ' Check the pads.' : ''}
            {rec?.edited ? ' Adjusted by hand.' : ''}
          </p>
          <div className="button-row">
            <button type="button" className="small" onClick={() => void detect()} disabled={!image || !!busy}>
              Detect again
            </button>
            <button type="button" className="small" onClick={resetToDetected} disabled={!det || !rec || (sameLadder(rec.ladder, det.ladder) && !rec.nudges.some(Boolean))}>
              Reset to detected
            </button>
            <button type="button" className="small" onClick={flip} disabled={!rec} title="Pad 1 is at the other end">
              Flip order
            </button>
          </div>
          {ladder && (
            <label className="field">
              Pad size, photo pixels
              <div className="control">
                <input type="range" min={8} max={Math.max(40, Math.round(ladder.size * 2))} value={Math.round(ladder.size)} onChange={(e) => setPadSize(Number(e.target.value))} />
                <input type="number" className="narrow" min={8} value={Math.round(ladder.size)} onChange={(e) => setPadSize(Number(e.target.value))} />
              </div>
            </label>
          )}

          <div className="pad-white">
            <strong className="small">White reference</strong>
            <p className="small">{whiteSummary(readings, whitePoints.length)}</p>
            {(selectedWhite !== null || whitePoints.length > 0) && (
              <div className="button-row">
                {selectedWhite !== null && (
                  <button type="button" className="small" onClick={removeWhite}>
                    Remove this point
                  </button>
                )}
                {whitePoints.length > 0 && (
                  <button type="button" className="small" onClick={() => void save({ whitePoints: [] })}>
                    Clear white points
                  </button>
                )}
              </div>
            )}
          </div>
          {(whiteClipped || clippedPads > 0 || whiteUneven) && (
            <ul className="warnings">
              {whiteClipped && <li>The white is overexposed (at the top of the camera's range), so the correction may be off.</li>}
              {clippedPads > 0 && (
                <li>
                  {clippedPads} pad{clippedPads === 1 ? ' is' : 's are'} overexposed too. For new photos, lock the exposure a stop lower.
                </li>
              )}
              {whiteUneven && <li>The white varies a lot along the strip; check the white areas, or click white points.</li>}
            </ul>
          )}

          {noValues && readings.length > 0 && (
            <p className="small pad-cal-note">
              No chart calibration yet, so there are no values. <Link to="/calibrate">Calibrate the chart</Link>, or import a calibration
              file there.
            </p>
          )}
          {!noValues && uncalibrated > 0 && readings.length > 0 && (
            <p className="small pad-cal-note">
              {uncalibrated} row{uncalibrated === 1 ? '' : 's'} of the chart {uncalibrated === 1 ? 'has' : 'have'} no sampled blocks yet, so{' '}
              {uncalibrated === 1 ? 'that pad has' : 'those pads have'} no value (—). <Link to="/calibrate">Calibrate</Link>
            </p>
          )}
          <ol className="pad-list">
            {readings.map((r, k) => {
              const m = matches[k] ?? null
              const flags = padFlags(r, m)
              const chip = CHIPS.find((c) => flags.includes(c.flag))
              const out = m?.flags.includes('outside-kit')
              return (
                <li key={k}>
                  <button
                    type="button"
                    className={`pad-row${k === selected ? ' selected' : ''}`}
                    onClick={() => {
                      setSelected(k)
                      setSelectedWhite(null)
                      const c = ladder && { x: ladder.first.x + (k / (PAD_COUNT - 1)) * (ladder.last.x - ladder.first.x), y: ladder.first.y + (k / (PAD_COUNT - 1)) * (ladder.last.y - ladder.first.y) }
                      if (c && ladder) viewerApi.current?.focus(c, ladder.size)
                    }}
                    aria-pressed={k === selected}
                    title={flags.length ? flags.map((f) => FLAG_WORDS[f]).join(', ') : undefined}
                  >
                    <span className="pad-num">{k + 1}</span>
                    <span className="swatch" style={{ background: labToCss(r.lab) }} />
                    <span className="pad-name">{CHART[k].name}</span>
                    {cal && !noValues && <span className={`pad-value${out ? ' out' : ''}`}>{m ? m.text : '—'}</span>}
                    {chip && <span className={`pad-flag${chip.nogo ? ' nogo' : ''}`}>{chip.text}</span>}
                  </button>
                </li>
              )
            })}
          </ol>
          {matches.some((m) => m?.flags.includes('outside-kit')) && (
            <p className="hint">Values in red are outside the kit's range (the black boxes on the chart). Hover a pad for all its flags.</p>
          )}

          {sel && selected !== null && (
            <div className="details">
              <div className="muted small">Selected pad</div>
              <h2>
                {selected + 1}. {CHART[selected].name}
              </h2>
              {selMatch && cal && (
                <div className="pad-reading">
                  <span className={`pad-reading-value${selMatch.flags.includes('outside-kit') ? ' out' : ''}`}>
                    {CHART[selected].unit ? `${selMatch.text} ${CHART[selected].unit}` : `${CHART[selected].name} ${selMatch.text}`}
                  </span>
                  <span className={`badge ${quality(selMatch).tone}`}>{quality(selMatch).text}</span>
                </div>
              )}
              {!selMatch && cal && !noValues && <p className="small muted">This row of the chart has no sampled blocks yet, so there's no value.</p>}
              <div className="swatch-row">
                <figure>
                  <span className="swatch" style={{ width: 44, height: 44, background: labToCss(sel.lab) }} />
                  <figcaption>{sel.white ? 'Pad, corrected' : 'Pad'}</figcaption>
                </figure>
                {selMatch && (
                  <figure>
                    <span className="swatch" style={{ width: 44, height: 44, background: labToCss(selMatch.point) }} />
                    <figcaption>On the chart</figcaption>
                  </figure>
                )}
                <figure>
                  <span className="swatch" style={{ width: 44, height: 44, background: labToCss(sel.labRaw) }} />
                  <figcaption>As shot</figcaption>
                </figure>
              </div>
              <dl className="kv">
                {selMatch && cal && (
                  <>
                    <dt>Chart</dt>
                    <dd>{chartPosition(CHART[selected], selMatch)}</dd>
                    <dt>Match</dt>
                    <dd>ΔE00 {selMatch.deltaE.toFixed(1)}</dd>
                    <dt>Kit range</dt>
                    <dd>
                      {kitRangeText(CHART[selected], cal.rows[selected])}
                      {cal.rows[selected].kitRange ? (selMatch.flags.includes('outside-kit') ? ', outside' : ', inside') : ''}
                    </dd>
                  </>
                )}
                <dt>L* a* b*</dt>
                <dd>{sel.lab.map((v) => v.toFixed(1)).join(', ')}</dd>
                <dt>Pixels</dt>
                <dd>
                  {sel.kept} of {sel.pixels} kept
                </dd>
                <dt>Spread</dt>
                <dd>ΔE {sel.spread.toFixed(1)}</dd>
                <dt>Clipped</dt>
                <dd>{Math.round(sel.clipped * 100)} %</dd>
                <dt>Nudged</dt>
                <dd>{nudges[selected] ? `${nudges[selected]!.x.toFixed(0)}, ${nudges[selected]!.y.toFixed(0)} px` : 'no'}</dd>
              </dl>
              {problems.length > 0 && (
                <ul className="warnings">
                  {problems.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              )}
              {nudges[selected] && (
                <div className="button-row">
                  <button type="button" className="small" onClick={resetNudge}>
                    Undo nudge
                  </button>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
      <Toast notice={notice} onClose={() => setNotice(null)} />
    </div>
  )
}
