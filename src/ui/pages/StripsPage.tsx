/**
 * Step 2: add strip photos in batches and label them: fountain, sample type, test day and strip
 * number. Select several photos to label them together; view them all in time order or grouped
 * by fountain and sample type (optionally split by day).
 */

import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { progress, reconcile } from '../../calibration/calibration'
import { addPhotos, db, findMissingPads, readFountains, removePhotos } from '../../db/appdb'
import { CURRENT_CALIBRATION, type PadRecord, type PhotoRow } from '../../db/db'
import {
  DEFAULT_FOUNTAINS,
  SAMPLE_TYPE_NAME,
  byTaken,
  countStrips,
  emptyLabels,
  fountainTitle,
  groupStrips,
  needsLabels,
  stripConflicts,
  stripShots,
  type Fountain,
  type StripGroup,
  type StripItem,
  type StripLabels,
} from '../../strips/labels'
import { NO_SELECTION, clickSelect, pruneSelection, selectOnly, type Selection } from '../../strips/selection'
import { dayOf, formatDay, localDateTime } from '../../strips/time'
import { DropZone, Toast, addResultNotice, useNotice } from '../components'
import { useStoredState } from '../hooks'
import { FountainEditor } from '../strips/FountainEditor'
import { LabelPanel } from '../strips/LabelPanel'
import { StripCard, type CardClick, type PadStatus } from '../strips/StripCard'
import { thumbUrl, useReleaseRemovedThumbs } from '../thumbs'

const EMPTY_PHOTOS: PhotoRow[] = []
const EMPTY_LABELS: StripLabels[] = []
const EMPTY_PADS: PadRecord[] = []
/** Below this share of shadow lines lining up, a detection is worth checking by eye. */
const PADS_FIT_OK = 0.6

function padStatusOf(r: PadRecord): PadStatus {
  if (r.edited) return 'ok'
  return r.detection && r.detection.fit >= PADS_FIT_OK ? 'ok' : 'check'
}
const START_FOUNTAINS = DEFAULT_FOUNTAINS as Fountain[]

type View = 'all' | 'grouped'

const sameLabels = (a: StripLabels, b: StripLabels) =>
  a.fountain === b.fountain && a.sampleType === b.sampleType && a.testDay === b.testDay && a.strip === b.strip

function groupTitle(g: StripGroup, fountains: readonly Fountain[]): string {
  if (g.unlabeled) return 'Needs labels'
  const title = `${fountainTitle(g.fountain!, fountains)} — ${SAMPLE_TYPE_NAME[g.sampleType!]}`
  return g.testDay ? `${title} · ${formatDay(g.testDay)}` : title
}

export function StripsPage() {
  const photos = useLiveQuery(() => db.photos.where('kind').equals('strip').toArray(), [], EMPTY_PHOTOS)
  const labelRows = useLiveQuery(() => db.labels.toArray(), [], EMPTY_LABELS)
  const padRows = useLiveQuery(() => db.pads.toArray(), [], EMPTY_PADS)
  const navigate = useNavigate()
  const fountains = useLiveQuery(() => readFountains(), [], START_FOUNTAINS)
  const chartBlocks = useLiveQuery(
    async () => {
      const rec = await db.calibrations.get(CURRENT_CALIBRATION)
      return rec ? progress(reconcile(rec.cal).cal).done : 0
    },
    [],
    null,
  )

  const [view, setView] = useStoredState<View>('proper-water.strips.view', 'all')
  const [byDay, setByDay] = useStoredState('proper-water.strips.byDay', false)
  const [sel, setSel] = useState<Selection>(NO_SELECTION)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [notice, setNotice] = useNotice()

  const photoById = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos])
  useReleaseRemovedThumbs('strip', photos === EMPTY_PHOTOS ? undefined : photos)

  // One StripItem per photo, reused while its name, time and labels are unchanged, so the
  // memoized cards only re-render when their own photo changes.
  const itemCache = useRef(new Map<string, StripItem>())
  const items = useMemo<StripItem[]>(() => {
    const labels = new Map(labelRows.map((l) => [l.id, l]))
    const next = new Map<string, StripItem>()
    const out = photos.map((p) => {
      const taken = p.taken?.local ?? localDateTime(p.lastModified)
      const l = labels.get(p.id) ?? emptyLabels(p.id, dayOf(taken))
      const old = itemCache.current.get(p.id)
      const item =
        old && old.name === p.name && old.taken === taken && sameLabels(old.labels, l)
          ? old
          : { id: p.id, name: p.name, taken, fileDated: p.taken?.source !== 'exif', labels: l }
      next.set(p.id, item)
      return item
    })
    itemCache.current = next
    return out
  }, [photos, labelRows])

  const groups = useMemo(() => (view === 'grouped' ? groupStrips(items, fountains, { byDay }) : null), [items, fountains, byDay, view])
  const order = useMemo(() => (groups ? groups.flatMap((g) => g.items) : [...items].sort(byTaken)), [groups, items])
  const orderIds = useMemo(() => order.map((i) => i.id), [order])
  const orderRef = useRef(orderIds)
  orderRef.current = orderIds
  const existing = useMemo(() => new Set(orderIds), [orderIds])
  const selection = useMemo(() => pruneSelection(sel, existing), [sel, existing])
  const selected = useMemo(() => order.filter((i) => selection.ids.has(i.id)), [order, selection])
  const conflicts = useMemo(() => stripConflicts(items), [items])
  const shots = useMemo(() => stripShots(items), [items])
  const labeled = items.filter((i) => !needsLabels(i.labels)).length
  const perFountain = useMemo(() => {
    const m = new Map<string, number>()
    for (const i of items) if (i.labels.fountain) m.set(i.labels.fountain, (m.get(i.labels.fountain) ?? 0) + 1)
    return m
  }, [items])
  const storedMB = photos.reduce((s, p) => s + (p.blob ? p.size : 0), 0) / 1048576
  const padStatus = useMemo(() => new Map(padRows.map((r) => [r.id, padStatusOf(r)])), [padRows])
  // Strips from a project file without their photo can't be measured here.
  const missingPads = photos.filter((p) => !padStatus.has(p.id) && p.blob).length
  const openPads = useCallback((id: string) => navigate(`/strips/${id}`), [navigate])

  const findPads = async () => {
    setNotice({ kind: 'info', text: `Finding pads: 0 of ${missingPads}…`, sticky: true })
    const res = await findMissingPads((done, total) => setNotice({ kind: 'info', text: `Finding pads: ${done} of ${total}…`, sticky: true }))
    setNotice(
      res.failed.length
        ? { kind: 'error', text: `Found pads in ${res.found} photo${res.found === 1 ? '' : 's'}; couldn't in ${res.failed.join(', ')}.` }
        : { kind: 'info', text: `Found pads in ${res.found} photo${res.found === 1 ? '' : 's'}.` },
    )
  }

  const preview =
    (previewId && selection.ids.has(previewId) ? photoById.get(previewId) : undefined) ??
    (selected[0] ? photoById.get(selected[0].id) : undefined)

  const onCardClick = useCallback((c: CardClick) => {
    setSel((s) => clickSelect(s, orderRef.current, c.id, c))
    setPreviewId(c.id)
  }, [])

  // ⌘/Ctrl-A selects every photo shown; Escape clears the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setSel(selectOnly(orderRef.current))
      } else if (e.key === 'Escape') {
        setSel(NO_SELECTION)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const onFiles = async (files: File[]) => {
    setNotice({ kind: 'info', text: `Adding ${files.length} photo${files.length === 1 ? '' : 's'}…`, sticky: true })
    const res = await addPhotos(files, 'strip', (done, total) =>
      setNotice({ kind: 'info', text: `Adding photos: ${done} of ${total}…`, sticky: true }),
    )
    if (res.added.length) {
      // Select the new photos, ready to label.
      setSel(selectOnly(res.added.map((p) => p.id)))
      setPreviewId(res.added[0].id)
    }
    const note = res.added.length > 1 ? "; they're selected, ready to label" : "; it's selected, ready to label"
    setNotice(addResultNotice(res, 'strip', res.added.length ? note : ''))
  }

  const removeSelected = async () => {
    const ids = [...selection.ids]
    const n = ids.length
    if (!window.confirm(`Remove ${n} photo${n === 1 ? '' : 's'} and ${n === 1 ? 'its' : 'their'} labels from this browser? The files on your computer aren't affected.`)) return
    await removePhotos(ids)
    setSel(NO_SELECTION)
  }

  const card = (i: StripItem) => (
    <StripCard
      key={i.id}
      item={i}
      thumb={thumbUrl(photoById.get(i.id)!)}
      selected={selection.ids.has(i.id)}
      conflict={conflicts.has(i.id)}
      shots={shots.get(i.id) ?? 1}
      pads={padStatus.get(i.id) ?? 'none'}
      grouped={view === 'grouped'}
      noPhoto={!photoById.get(i.id)?.blob}
      onClick={onCardClick}
      onOpen={openPads}
    />
  )

  return (
    <div className="strips">
      <section className="card">
        <div className="card-head">
          <h1>Strip photos</h1>
          {photos.length > 0 && (
            <span className="badge s-info">
              {labeled} of {photos.length} labeled
            </span>
          )}
        </div>
        <p className="muted">
          Add strip photos in batches. Each photo's test day comes from when it was taken. Then select photos and label them
          together: fountain, sample (first-draw or flush), test day and strip number.
        </p>
        {chartBlocks === 0 && (
          <p className="notice info small">
            The color chart isn't calibrated yet. Do that once on the <Link to="/calibrate">Calibrate</Link> tab; reading the
            strips needs it.
          </p>
        )}
        <DropZone onFiles={(f) => void onFiles(f)}>
          <strong>Add strip photos</strong>
          <span className="muted small">Drop a batch of original photos here, or click to choose</span>
        </DropZone>
      </section>

      {photos.length > 0 && (
        <div className="strips-layout">
          <section className="card">
            <div className="grid-toolbar">
              <div className="segmented" role="group" aria-label="View">
                <button type="button" className={view === 'all' ? 'on' : ''} aria-pressed={view === 'all'} onClick={() => setView('all')}>
                  All photos
                </button>
                <button
                  type="button"
                  className={view === 'grouped' ? 'on' : ''}
                  aria-pressed={view === 'grouped'}
                  onClick={() => setView('grouped')}
                >
                  By fountain
                </button>
              </div>
              {view === 'grouped' && (
                <label className="check">
                  <input type="checkbox" checked={byDay} onChange={(e) => setByDay(e.target.checked)} />
                  Split by day
                </label>
              )}
              {missingPads > 0 && (
                <button type="button" className="small" onClick={() => void findPads()} title="Photos added before pad detection existed">
                  Find pads ({missingPads})
                </button>
              )}
              <span className="spacer" />
              <span className="muted small">Select</span>
              <button type="button" className="small" onClick={() => setSel(selectOnly(orderIds))}>
                All
              </button>
              <button
                type="button"
                className="small"
                onClick={() => setSel(selectOnly(order.filter((i) => needsLabels(i.labels)).map((i) => i.id)))}
                disabled={labeled === items.length}
              >
                Needs labels
              </button>
              <button type="button" className="small" onClick={() => setSel(NO_SELECTION)} disabled={selection.ids.size === 0}>
                None
              </button>
              {selection.ids.size > 0 && (
                // Narrow screens only: the label panel sits below the grid there.
                <button
                  type="button"
                  className="small primary jump-to-labels"
                  onClick={() => document.getElementById('label-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                >
                  Edit labels ({selection.ids.size})
                </button>
              )}
            </div>

            {groups ? (
              groups.map((g) => {
                const clash = g.items.filter((i) => conflicts.has(i.id)).length
                const strips = countStrips(g.items)
                const photosIn = g.items.length
                return (
                  <div className={`strip-group${g.unlabeled ? ' unlabeled' : ''}`} key={g.key}>
                    <div className="group-head">
                      <h3>{groupTitle(g, fountains)}</h3>
                      <span className="muted small">
                        {g.unlabeled
                          ? `${photosIn} photo${photosIn === 1 ? '' : 's'}`
                          : `${strips} strip${strips === 1 ? '' : 's'}${strips === photosIn ? '' : `, ${photosIn} photos`}`}
                      </span>
                      {clash > 0 && <span className="badge s-fail">{clash} share a number but weren't shot together</span>}
                      <span className="spacer" />
                      <button type="button" className="small" onClick={() => setSel(selectOnly(g.items.map((i) => i.id)))}>
                        Select group
                      </button>
                    </div>
                    <div className="strip-grid">{g.items.map(card)}</div>
                  </div>
                )
              })
            ) : (
              <div className="strip-grid">{order.map(card)}</div>
            )}
            <p className="hint">
              {photos.length} photo{photos.length === 1 ? '' : 's'}, {storedMB.toFixed(storedMB < 10 ? 1 : 0)} MB, stored in this
              browser only.
            </p>
          </section>

          <LabelPanel
            selected={selected}
            all={items}
            fountains={fountains}
            preview={preview}
            conflicts={conflicts}
            onClear={() => setSel(NO_SELECTION)}
            onRemove={() => void removeSelected()}
          />
        </div>
      )}

      <FountainEditor fountains={fountains} counts={perFountain} onNotice={setNotice} />
      <Toast notice={notice} onClose={() => setNotice(null)} />
    </div>
  )
}
