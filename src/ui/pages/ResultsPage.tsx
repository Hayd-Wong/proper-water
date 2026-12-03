/**
 * Step 5: one reading per strip (its repeat shots averaged), mean ± SD per fountain and sample
 * type, and the files to take them away: CSVs for spreadsheets and a project file for the group.
 */

import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { Link } from 'react-router'
import { CHART, type ChartRowDef } from '../../chart/definition'
import { reconcile } from '../../calibration/calibration'
import type { Calibration } from '../../calibration/types'
import { applyProjectImport, db, exportProject, planProjectImport, readFountains } from '../../db/appdb'
import { CURRENT_CALIBRATION, type PadRecord, type PhotoRow } from '../../db/db'
import { csvFilename, stripsCsv, summaryCsv } from '../../results/csv'
import { FLAG_WORDS, QUALITY_FLAGS } from '../../results/flags'
import { parseProject, projectFilename } from '../../results/project'
import { buildStrips, groupResults, type ParamSummary, type ResultGroup, type StripReading, type StripResult } from '../../results/results'
import { DEFAULT_FOUNTAINS, SAMPLE_TYPE_NAME, emptyLabels, type Fountain, type StripItem, type StripLabels } from '../../strips/labels'
import { dayOf, formatShortDay, localDateTime } from '../../strips/time'
import { FileButton, Toast, download, errorText, useNotice } from '../components'
import { useStoredState } from '../hooks'

const EMPTY_PHOTOS: PhotoRow[] = []
const EMPTY_LABELS: StripLabels[] = []
const EMPTY_PADS: PadRecord[] = []
const START_FOUNTAINS = DEFAULT_FOUNTAINS as Fountain[]

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const unitOf = (def: ChartRowDef) => (def.unit ? ` ${def.unit}` : '')

function kitRangeText(cal: Calibration | null, k: number): string {
  const r = cal?.rows[k]?.kitRange
  if (!r) return ''
  return r.min === r.max ? `${r.min}` : `${r.min}–${r.max}`
}

function groupTitle(g: Pick<ResultGroup, 'fountain' | 'sampleType' | 'testDay'>, fountains: readonly Fountain[]): string {
  const b = fountains.find((f) => f.code === g.fountain)?.building.trim()
  return [g.fountain, b, SAMPLE_TYPE_NAME[g.sampleType], g.testDay ? formatShortDay(g.testDay) : null].filter(Boolean).join(' · ')
}

/** A summary cell's tooltip: everything behind the mean. */
function summaryTitle(p: ParamSummary, def: ChartRowDef): string {
  if (p.strips === 0) return 'No readings: this row of the chart may not be calibrated.'
  if (p.n === 0) return `All ${p.strips} readings matched no chart block, so there's no mean.`
  const parts = [`Mean ${p.text}${p.sdText ? ` ± ${p.sdText}` : ''}${unitOf(def)}, n = ${p.n}`]
  if (p.leftOut) parts.push(`${p.leftOut} left out (matched no chart block)`)
  const lo = String(Number(p.min!.toFixed(p.decimals)))
  const hi = String(Number(p.max!.toFixed(p.decimals)))
  if (p.n > 1) parts.push(lo === hi ? `all ${lo}` : `range ${lo}–${hi}`)
  if (p.atLeast) parts.push('includes readings at the top of the chart, so the mean is a lower bound')
  if (p.outsideCount) parts.push(`${p.outsideCount} outside the kit's range`)
  if (p.flagged) parts.push(`${p.flagged} flagged (rough match, overexposed, …)`)
  return parts.join('; ')
}

function SummaryCell({ p, def }: { p: ParamSummary; def: ChartRowDef }) {
  if (p.n === 0)
    return (
      <td className="num empty" title={summaryTitle(p, def)}>
        {p.leftOut ? <span className="muted">no match</span> : '—'}
      </td>
    )
  return (
    <td className={`num${p.outside ? ' out' : ''}`} title={summaryTitle(p, def)}>
      <span className="mean">{p.text}</span>
      {p.sdText !== null && <span className="sd"> ± {p.sdText}</span>}
      {(p.leftOut > 0 || p.flagged > 0) && (
        <span className="cell-notes">
          {p.leftOut > 0 && <span>n {p.n}</span>}
          {p.flagged > 0 && <span className="flag-dot" aria-label={`${p.flagged} flagged`} />}
        </span>
      )}
    </td>
  )
}

function readingTitle(r: StripReading, def: ChartRowDef): string {
  const words = r.flags.filter((f) => f !== 'white-plastic' && f !== 'chart-warning').map((f) => FLAG_WORDS[f])
  const shots = r.shots > 1 ? `; ${r.shots} shots, ΔE00 ${r.spread.toFixed(1)} apart` : ''
  return `${def.name}: ${r.match.text}${unitOf(def)}, match ΔE00 ${r.match.deltaE.toFixed(1)}${shots}${words.length ? `; ${words.join(', ')}` : ''}`
}

function StripCell({ r, def }: { r: StripReading | null; def: ChartRowDef }) {
  if (!r) return <td className="num empty">—</td>
  const noMatch = r.flags.includes('off-chart')
  const out = r.flags.includes('outside-kit')
  const flagged = r.flags.some((f) => QUALITY_FLAGS.includes(f))
  return (
    <td className={`num${noMatch ? ' nomatch' : out ? ' out' : ''}`} title={readingTitle(r, def)}>
      {r.match.text}
      {flagged && !noMatch && <span className="flag-dot" aria-label="flagged" />}
    </td>
  )
}

export function ResultsPage() {
  const photos = useLiveQuery(() => db.photos.where('kind').equals('strip').toArray(), [], EMPTY_PHOTOS)
  const labelRows = useLiveQuery(() => db.labels.toArray(), [], EMPTY_LABELS)
  const padRows = useLiveQuery(() => db.pads.toArray(), [], EMPTY_PADS)
  const fountains = useLiveQuery(() => readFountains(), [], START_FOUNTAINS)
  const calRec = useLiveQuery(async () => (await db.calibrations.get(CURRENT_CALIBRATION)) ?? null, [])
  const cal = useMemo(() => (calRec ? reconcile(calRec.cal).cal : null), [calRec])
  const [byDay, setByDay] = useStoredState('proper-water.results.byDay', false)
  const [notice, setNotice] = useNotice()

  const items = useMemo<StripItem[]>(() => {
    const labels = new Map(labelRows.map((l) => [l.id, l]))
    return photos.map((p) => {
      const taken = p.taken?.local ?? localDateTime(p.lastModified)
      return { id: p.id, name: p.name, taken, fileDated: p.taken?.source !== 'exif', labels: labels.get(p.id) ?? emptyLabels(p.id, dayOf(taken)) }
    })
  }, [photos, labelRows])
  const padMap = useMemo(() => new Map(padRows.map((r) => [r.id, r.readings])), [padRows])
  const { strips, skipped } = useMemo(() => buildStrips(items, padMap, cal), [items, padMap, cal])
  const groups = useMemo(() => groupResults(strips, fountains, cal, { byDay }), [strips, fountains, cal, byDay])
  const names = useMemo(() => new Map(photos.map((p) => [p.id, p.name])), [photos])
  const blocks = cal ? cal.rows.reduce((n, r) => n + r.blocks.filter(Boolean).length, 0) : 0
  const photosInStrips = strips.reduce((n, s) => n + s.shots.length, 0)

  const exportStrips = () => download(stripsCsv(strips, fountains), csvFilename('strips'), 'text/csv;charset=utf-8')
  const exportSummary = () => download(summaryCsv(groups, fountains, cal, byDay), csvFilename('summary'), 'text/csv;charset=utf-8')
  const exportProjectFile = async () => {
    try {
      download(await exportProject(__APP_VERSION__), projectFilename())
    } catch (e) {
      setNotice({ kind: 'error', text: `Couldn't make the project file: ${errorText(e)}` })
    }
  }

  const importProjectFile = async (files: File[]) => {
    const file = files[0]
    try {
      const plan = await planProjectImport(parseProject(await file.text()))
      const replaceChanged =
        plan.changed > 0 &&
        window.confirm(
          `${plural(plan.changed, 'strip photo')} in ${file.name} ${plan.changed === 1 ? 'is' : 'are'} already here with different labels or pads. Replace ${plan.changed === 1 ? 'it' : 'them'} with the file's version? Cancel keeps yours (new ones are still added).`,
        )
      const replaceCalibration =
        plan.calibration === 'differs' &&
        window.confirm(
          `${file.name} has a different chart calibration (${plan.calibrationBlocks.file} blocks; yours has ${plan.calibrationBlocks.here}). Replace yours with it? Cancel keeps yours.`,
        )
      const res = await applyProjectImport(plan, { replaceChanged, replaceCalibration })
      const parts = [`From ${file.name}: ${res.added ? `added ${plural(res.added, 'strip photo')}` : 'no new strip photos'}`]
      if (plan.changed) parts.push(replaceChanged ? `replaced ${res.updated} that differed` : `kept your version of ${plan.changed}`)
      if (plan.same) parts.push(`${plan.same} already the same`)
      if (res.fountains) parts.push(`added ${plural(res.fountains, 'fountain')}`)
      if (res.calibration) parts.push('loaded its calibration')
      else if (plan.calibration === 'differs') parts.push('kept your calibration')
      setNotice({ kind: 'info', text: `${parts.join('; ')}.` })
    } catch (e) {
      setNotice({ kind: 'error', text: `Couldn't open ${file.name}: ${errorText(e)}` })
    }
  }

  const one = (ids: string[], single: string, many: string) => (ids.length === 1 ? single : many)
  const skippedNotes: { ids: string[]; text: string }[] = [
    { ids: skipped.needsLabels, text: one(skipped.needsLabels, 'still needs', 'still need') + ' a fountain, sample type or test day' },
    {
      ids: skipped.noNumber,
      text: one(skipped.noNumber, 'has no strip number yet (number it', 'have no strip number yet (number them') + ' so repeat shots are averaged)',
    },
    {
      ids: skipped.conflicts,
      text: one(skipped.conflicts, 'shares a strip number with a photo it wasn’t', 'share a strip number with a photo they weren’t') + ' taken with ("same #")',
    },
    { ids: skipped.noPads, text: one(skipped.noPads, 'has', 'have') + ' no pads found yet' },
  ].filter((s) => s.ids.length > 0)
  const nameList = (ids: string[]) => {
    const sorted = ids.map((id) => names.get(id) ?? id).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    const shown = sorted.slice(0, 4)
    return ids.length > 4 ? `${shown.join(', ')} and ${ids.length - 4} more` : shown.join(', ')
  }

  return (
    <div className="results">
      <section className="card">
        <div className="card-head">
          <h1>Results</h1>
          <span className="badge s-info">
            {plural(strips.length, 'strip')} · {plural(groups.length, 'group')}
          </span>
        </div>
        <p className="small">
          One reading per strip: its repeat shots' colors are averaged, then read off the chart. Groups are fountain and sample type
          {byDay ? ', split by test day' : ', across test days'}; n counts strips. Readings that match no chart block are left out of
          the mean and SD and counted (“n 2”); a dot marks means that include rough or overexposed readings. Hover any number for the
          details.
        </p>
        {calRec === null || blocks === 0 ? (
          <p className="notice">
            The chart isn't calibrated yet, so there are no values. <Link to="/calibrate">Calibrate the chart</Link> or import a
            calibration there, or open a project file below.
          </p>
        ) : null}
        {skippedNotes.length > 0 && (
          <div className="notice info">
            Not in the results yet ({plural(photos.length - photosInStrips, 'photo')}):
            <ul>
              {skippedNotes.map((s) => (
                <li key={s.text}>
                  {plural(s.ids.length, 'photo')} {s.text}: {nameList(s.ids)}
                </li>
              ))}
            </ul>
            <Link to="/strips">Label {photos.length - photosInStrips === 1 ? 'it' : 'them'} on the Strips page</Link>
          </div>
        )}
        <div className="results-controls">
          <label className="check">
            <input type="checkbox" checked={byDay} onChange={(e) => setByDay(e.target.checked)} />
            Split by day
          </label>
          <span className="spacer" />
          <button type="button" className="small" onClick={exportStrips} disabled={!strips.length}>
            Strips CSV
          </button>
          <button type="button" className="small" onClick={exportSummary} disabled={!groups.length}>
            Summary CSV
          </button>
          <button type="button" className="small" onClick={() => void exportProjectFile()} disabled={!photos.length}>
            Save project file
          </button>
          <FileButton className="small" accept=".json,application/json" onFiles={(f) => void importProjectFile(f)}>
            Open project file
          </FileButton>
        </div>
        <p className="hint">
          The project file has the labels, pads, readings, fountains and calibration, with small thumbnails but not the photos, for
          your group to open here. Opening one adds its strips to yours.
        </p>
      </section>

      {groups.length > 0 && (
        <section className="card">
          <h2>By fountain and sample</h2>
          <div className="table-wrap">
            <table className="results-table summary">
              <thead>
                <tr>
                  <th className="row-head">Test</th>
                  <th className="kit">Kit range</th>
                  {groups.map((g) => (
                    <th key={g.key} className="col-head" scope="col">
                      <span className="code">{g.fountain}</span>
                      <span className="sub">{fountains.find((f) => f.code === g.fountain)?.building.trim() || ' '}</span>
                      <span className="sub">
                        {SAMPLE_TYPE_NAME[g.sampleType]}
                        {g.testDay ? ` · ${formatShortDay(g.testDay)}` : ''}
                      </span>
                      <span className="sub">{plural(g.strips.length, 'strip')}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {CHART.map((def, k) => (
                  <tr key={def.key}>
                    <th className="row-head" scope="row">
                      {def.name}
                      {def.unit && <span className="muted"> {def.unit}</span>}
                    </th>
                    <td className="kit">{kitRangeText(cal, k)}</td>
                    {groups.map((g) => (
                      <SummaryCell key={g.key} p={g.params[k]} def={def} />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint">Mean ± SD (sample SD, n − 1). Red: the mean is outside the kit's range (the black boxes on the chart).</p>
        </section>
      )}

      {strips.length > 0 && (
        <section className="card">
          <h2>Strips</h2>
          <div className="table-wrap">
            <table className="results-table by-strip">
              <thead>
                <tr>
                  <th className="row-head">Strip</th>
                  <th>Shots</th>
                  {CHART.map((def) => (
                    <th key={def.key} className="num" title={`${def.name}${unitOf(def)}`} scope="col">
                      {def.abbr}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <StripRows key={g.key} group={g} fountains={fountains} byDay={byDay} />
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint">
            ppm except pH. Click a strip to check its pads. Red: outside the kit's range. Grey: matched no chart block (left out of the
            means). A dot: rough match, overexposed, uneven, or the repeat shots differ.
          </p>
        </section>
      )}

      {strips.length === 0 && photos.length > 0 && skippedNotes.length === 0 && (
        <section className="card">
          <p className="muted">No strips to show yet.</p>
        </section>
      )}
      <Toast notice={notice} onClose={() => setNotice(null)} />
    </div>
  )
}

function StripRows({ group, fountains, byDay }: { group: ResultGroup; fountains: readonly Fountain[]; byDay: boolean }) {
  return (
    <>
      <tr className="group-row">
        <th colSpan={2 + CHART.length} scope="rowgroup">
          <span className="group-label">
            {groupTitle(group, fountains)} <span className="muted">· {plural(group.strips.length, 'strip')}</span>
          </span>
        </th>
      </tr>
      {group.strips.map((s: StripResult) => (
        <tr key={s.key}>
          <th className="row-head" scope="row">
            <Link to={`/strips/${s.shots[0].id}`} title={s.shots.map((p) => p.name).join(', ')}>
              #{s.strip}
              {!byDay && group.days.length > 1 ? ` · ${formatShortDay(s.testDay)}` : ''}
            </Link>
          </th>
          <td className="num">{s.shots.length}</td>
          {s.readings.map((r, k) => (
            <StripCell key={k} r={r} def={CHART[k]} />
          ))}
        </tr>
      ))}
    </>
  )
}
