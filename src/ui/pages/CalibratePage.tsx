/**
 * Step 1: calibrate the color chart from photos of the kit bottle.
 *
 * Add the bottle photos, mark the bottle's edges on each (for the curvature warning), set the
 * block size, then click the middle of each block. Each sample is white-corrected against the
 * label right around it and saved in this browser; the whole chart exports as JSON.
 */

import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CHART, blockName, valueLabel } from '../../chart/definition'
import {
  emptyCalibration,
  progress,
  reconcile,
  stepBlock,
  stepRow,
  withBlock,
  withKitRange,
  type BlockRef,
} from '../../calibration/calibration'
import { orderedEdges, type BottleEdges } from '../../calibration/geometry'
import { calibrationFilename, parseCalibration, serializeCalibration } from '../../calibration/io'
import type { BlockSample, KitRange } from '../../calibration/types'
import { CURRENT_CALIBRATION, type PhotoRow } from '../../db/db'
import { addPhotos, clearCalibration, db, removePhoto, replaceCalibration, updateCalibration, updatePhoto } from '../../db/appdb'
import { canvasSupports } from '../../image/decode'
import { BottleViewer, type HoverPoint, type Marker, type ViewerApi } from '../calibrate/BottleViewer'
import { ChartGrid } from '../calibrate/ChartGrid'
import { Loupe } from '../calibrate/Loupe'
import { SampleDetails } from '../calibrate/SampleDetails'
import { sampleBlockAt } from '../calibrate/sampling'
import { DropZone, FileButton, download, errorText } from '../components'
import { createStore, useObjectUrl, usePhotoImage } from '../hooks'

const DEG = Math.PI / 180
const EMPTY: PhotoRow[] = []
const MIN_BLOCK = 6

type Notice = { kind: 'info' | 'error'; text: string } | null

function PhotoThumb({
  photo,
  active,
  samples,
  onSelect,
  onRemove,
}: {
  photo: PhotoRow
  active: boolean
  samples: number
  onSelect: () => void
  onRemove: () => void
}) {
  const url = useObjectUrl(photo.thumb)
  return (
    <div className={`photo-thumb${active ? ' active' : ''}`}>
      <button type="button" className="thumb-button" onClick={onSelect} title={photo.name} aria-pressed={active}>
        {url ? <img src={url} alt="" /> : <span className="thumb-placeholder" />}
        <span className="thumb-name">{photo.name}</span>
        <span className="thumb-meta">
          {samples} block{samples === 1 ? '' : 's'}
          {photo.edges ? '' : ' · no edges'}
        </span>
      </button>
      <button type="button" className="thumb-remove" onClick={onRemove} aria-label={`Remove ${photo.name}`} title="Remove photo">
        ×
      </button>
    </div>
  )
}

export function CalibratePage() {
  const photos = useLiveQuery(
    async () => (await db.photos.where('kind').equals('bottle').toArray()).sort((a, b) => a.addedAt.localeCompare(b.addedAt)),
    [],
    EMPTY,
  )
  const rec = useLiveQuery(() => db.calibrations.get(CURRENT_CALIBRATION), [])
  const { cal, dropped } = useMemo(() => (rec ? reconcile(rec.cal) : { cal: emptyCalibration(), dropped: [] as string[] }), [rec])
  const { done, total } = progress(cal)

  const [photoId, setPhotoId] = useState<string | null>(null)
  const photo = photos.find((p) => p.id === photoId) ?? photos[0]
  const { image, error: imageError } = usePhotoImage(photo)
  const blockSize = photo?.blockSize ?? 30

  // The selection is mirrored in a ref so a click can read it and move it on right away, before
  // its save finishes; otherwise a quick second click or key press would act on a stale block.
  const [sel, setSelState] = useState<BlockRef>({ row: 0, index: 0 })
  const selRef = useRef(sel)
  const setSel = useCallback((next: BlockRef | ((s: BlockRef) => BlockRef)) => {
    selRef.current = typeof next === 'function' ? next(selRef.current) : next
    setSelState(selRef.current)
  }, [])
  const [order, setOrder] = useState<'column' | 'row'>('column')
  const [mode, setMode] = useState<'sample' | 'edges'>('sample')
  const [pendingEdge, setPendingEdge] = useState<number | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [focus, setFocus] = useState<{ photoId: string; x: number; y: number; size: number } | null>(null)
  const hoverStore = useMemo(() => createStore<HoverPoint | null>(null), [])
  const viewerApi = useRef<ViewerApi | null>(null)
  const viewerCard = useRef<HTMLElement>(null)

  // A photo without edges starts in edge mode; once they're set, back to sampling.
  const hasEdges = !!photo?.edges
  useEffect(() => {
    setMode(hasEdges ? 'sample' : 'edges')
    setPendingEdge(null)
  }, [photo?.id, hasEdges])

  useEffect(() => {
    if (import.meta.env.DEV) Object.assign(window, { __pwViewer: viewerApi })
  }, [])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), notice.kind === 'error' ? 9000 : 5000)
    return () => clearTimeout(t)
  }, [notice])

  const selSample = cal.rows[sel.row].blocks[sel.index]

  const markers = useMemo<Marker[]>(() => {
    if (!photo) return []
    const out: Marker[] = []
    cal.rows.forEach((row, r) =>
      row.blocks.forEach((s, i) => {
        if (!s || s.photoId !== photo.id) return
        out.push({
          key: `${r}-${i}`,
          x: s.x,
          y: s.y,
          size: s.blockSize,
          cosTheta: s.theta === null ? 1 : Math.cos(s.theta * DEG),
          label: `${CHART[r].abbr} ${valueLabel(CHART[r], i)}`,
          warn: s.warnings.length > 0,
          selected: sel.row === r && sel.index === i,
        })
      }),
    )
    return out
  }, [cal, photo, sel])

  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of cal.rows) for (const s of r.blocks) if (s) m.set(s.photoId, (m.get(s.photoId) ?? 0) + 1)
    return m
  }, [cal])

  const onFiles = useCallback(async (files: File[]) => {
    setNotice({ kind: 'info', text: `Adding ${files.length} photo${files.length === 1 ? '' : 's'}…` })
    const res = await addPhotos(files, 'bottle')
    if (res.added.length) setPhotoId(res.added[res.added.length - 1].id)
    const parts: string[] = []
    if (res.added.length) parts.push(`Added ${res.added.length} photo${res.added.length === 1 ? '' : 's'}.`)
    if (res.duplicates.length) parts.push(`Already added: ${res.duplicates.join(', ')}.`)
    if (res.failed.length) parts.push(`Couldn't add ${res.failed.map((f) => `${f.name} (${f.reason})`).join('; ')}.`)
    setNotice({ kind: res.failed.length ? 'error' : 'info', text: parts.join(' ') })
  }, [])

  const onRemove = useCallback(
    async (p: PhotoRow) => {
      if (!window.confirm(`Remove ${p.name} from this browser? Blocks already sampled from it stay in the calibration.`)) return
      await removePhoto(p.id)
      if (photoId === p.id) setPhotoId(null)
    },
    [photoId],
  )

  const onSample = useCallback(
    async (x: number, y: number) => {
      if (!photo || !image) return
      const ref = selRef.current
      let sample: BlockSample
      try {
        sample = sampleBlockAt(image, photo, CHART[ref.row].values[ref.index], x, y)
      } catch (e) {
        setNotice({ kind: 'error', text: errorText(e) })
        return
      }
      setSel(stepBlock(cal, ref, order, 1))
      setNotice(null)
      try {
        await updateCalibration((c) => withBlock(c, ref, sample))
      } catch (e) {
        setNotice({ kind: 'error', text: `Couldn't save ${blockName(CHART[ref.row], ref.index)}: ${errorText(e)}` })
      }
    },
    [photo, image, cal, order, setSel],
  )

  const onEdgeClick = useCallback(
    async (x: number) => {
      if (!photo) return
      if (pendingEdge === null) return setPendingEdge(x)
      const edges = orderedEdges(pendingEdge, x)
      setPendingEdge(null)
      if (!edges) return setNotice({ kind: 'error', text: 'Those edges are too close together. Click the left edge, then the right edge.' })
      await updatePhoto(photo.id, { edges })
      setMode('sample')
    },
    [photo, pendingEdge],
  )

  const onEdgesChange = useCallback((edges: BottleEdges) => photo && void updatePhoto(photo.id, { edges }), [photo])

  const setBlockSize = useCallback(
    (n: number) => {
      if (!photo || !Number.isFinite(n)) return
      void updatePhoto(photo.id, { blockSize: Math.max(MIN_BLOCK, Math.min(Math.round(photo.height / 4), Math.round(n))) })
    },
    [photo],
  )

  const clearSelected = useCallback(() => void updateCalibration((c) => withBlock(c, selRef.current, null)), [])

  const onShow = useCallback(() => {
    if (!selSample) return
    setPhotoId(selSample.photoId)
    setFocus({ photoId: selSample.photoId, x: selSample.x, y: selSample.y, size: selSample.blockSize })
  }, [selSample])

  useEffect(() => {
    if (focus && image && photo?.id === focus.photoId) {
      viewerApi.current?.focus(focus.x, focus.y, focus.size)
      const card = viewerCard.current
      const view = card?.querySelector('.viewer')?.getBoundingClientRect()
      if (card && view && (view.top < 60 || view.bottom > window.innerHeight)) card.scrollIntoView({ block: 'start', behavior: 'smooth' })
      setFocus(null)
    }
  }, [focus, image, photo?.id])

  const onKitRange = useCallback((row: number, range: KitRange | null) => void updateCalibration((c) => withKitRange(c, row, range)), [])

  const exportCal = () => download(serializeCalibration(cal, __APP_VERSION__), calibrationFilename())

  const importCal = async (files: File[]) => {
    try {
      const { cal: next, dropped: lost } = parseCalibration(await files[0].text())
      const n = progress(next)
      if (done > 0 && !window.confirm(`Replace the current calibration (${done} blocks) with ${files[0].name} (${n.done} blocks)?`)) return
      await replaceCalibration(next)
      setNotice({
        kind: 'info',
        text: `Loaded ${files[0].name}: ${n.done} of ${n.total} blocks.${lost.length ? ` Left out (not on this chart): ${lost.join(', ')}.` : ''}`,
      })
    } catch (e) {
      setNotice({ kind: 'error', text: `Couldn't load ${files[0].name}: ${errorText(e)}` })
    }
  }

  const resetCal = async () => {
    if (window.confirm('Clear every sampled block and kit range? Export the calibration first if you want a copy.')) await clearCalibration()
  }

  // Keyboard shortcuts (ignored while typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      switch (e.key) {
        case '[':
          setBlockSize(blockSize - 1)
          break
        case ']':
          setBlockSize(blockSize + 1)
          break
        case '{':
          setBlockSize(blockSize - 5)
          break
        case '}':
          setBlockSize(blockSize + 5)
          break
        case 'ArrowRight':
          setSel((s) => stepBlock(cal, s, 'row', 1))
          break
        case 'ArrowLeft':
          setSel((s) => stepBlock(cal, s, 'row', -1))
          break
        case 'ArrowDown':
          setSel((s) => stepRow(cal, s, 1))
          break
        case 'ArrowUp':
          setSel((s) => stepRow(cal, s, -1))
          break
        case 'n':
          setSel((s) => stepBlock(cal, s, order, 1))
          break
        case 'p':
          setSel((s) => stepBlock(cal, s, order, -1))
          break
        case 'e':
          setMode('edges')
          setPendingEdge(null)
          break
        case 'Escape':
          setMode(hasEdges ? 'sample' : 'edges')
          setPendingEdge(null)
          break
        case 'f':
          viewerApi.current?.fit()
          break
        case '=':
        case '+':
          viewerApi.current?.zoom(1.25)
          break
        case '-':
          viewerApi.current?.zoom(0.8)
          break
        case 'Backspace':
        case 'Delete':
          clearSelected()
          break
        default:
          return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [blockSize, cal, order, hasEdges, setBlockSize, clearSelected, setSel])

  const p3Fallback = photo?.sourceSpace === 'display-p3' && !canvasSupports('display-p3')

  return (
    <div className="calibrate">
      <section className="card">
        <div className="card-head">
          <h1>Calibrate the color chart</h1>
          <span className="badge s-info">
            {done} of {total} blocks
          </span>
        </div>
        <p className="muted">
          Do this once per kit. Add your bottle photos, mark the bottle's left and right edges on each, set the block size, then
          click the middle of each block. Each block is corrected against the white label right above and below it, so the
          bottle's curve and the light's falloff cancel out.
        </p>
        {dropped.length > 0 && (
          <p className="notice error">The chart definition changed, so these saved samples were left out: {dropped.join(', ')}.</p>
        )}
        <div className="photo-strip">
          {photos.map((p) => (
            <PhotoThumb
              key={p.id}
              photo={p}
              active={p.id === photo?.id}
              samples={counts.get(p.id) ?? 0}
              onSelect={() => setPhotoId(p.id)}
              onRemove={() => void onRemove(p)}
            />
          ))}
          <DropZone onFiles={(f) => void onFiles(f)}>
            <strong>Add bottle photos</strong>
            <span className="muted small">Drop the original JPEGs here, or click to choose</span>
          </DropZone>
        </div>
      </section>

      {photo && (
        <div className="cal-layout">
          <section className="card viewer-card" ref={viewerCard}>
            <div className="viewer-toolbar">
              <span className="viewer-title" title={photo.name}>
                {photo.name}
                <span className="muted">
                  {' '}
                  · {photo.width}×{photo.height} · {photo.sourceSpace === 'display-p3' ? 'Display P3' : 'sRGB'}
                </span>
              </span>
              <span className="spacer" />
              <button
                type="button"
                className={`small${mode === 'edges' ? ' primary' : ''}`}
                onClick={() => {
                  setMode('edges')
                  setPendingEdge(null)
                }}
              >
                Set bottle edges
              </button>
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
            {p3Fallback && (
              <p className="notice error">
                This photo is Display P3, but this browser can only read it as sRGB, so saturated colors may clip. Use Chrome or Safari.
              </p>
            )}
            {image ? (
              <BottleViewer
                image={image}
                edges={photo.edges}
                blockSize={blockSize}
                mode={mode}
                pendingEdge={pendingEdge}
                markers={markers}
                cursorLabel={blockName(CHART[sel.row], sel.index)}
                onSample={(x, y) => void onSample(x, y)}
                onEdgeClick={(x) => void onEdgeClick(x)}
                onEdgesChange={onEdgesChange}
                onHover={(p) => hoverStore.set(p)}
                apiRef={viewerApi}
              />
            ) : (
              <div className="viewer viewer-msg">{imageError ? `Couldn't open this photo: ${imageError}` : 'Opening photo…'}</div>
            )}
            <p className="hint">
              Pinch or ⌘-scroll to zoom, scroll or drag to pan, and drag a green edge line to adjust it. Click the middle of a
              block to sample it: yellow is the sampled middle, dashed blue is the white label it's corrected against. Keys: [ ]
              block size (with Shift: ×5), ← → ↑ ↓ choose a block, N / P next or previous, Backspace clears, E edges, F fit.
            </p>
          </section>

          <aside className="card side">
            <label className="field">
              Block size, in photo pixels
              <div className="control">
                <input
                  type="range"
                  min={MIN_BLOCK}
                  max={Math.max(MIN_BLOCK + 1, Math.round(photo.height / 12))}
                  value={blockSize}
                  onChange={(e) => setBlockSize(Number(e.target.value))}
                />
                <input
                  type="number"
                  className="narrow"
                  min={MIN_BLOCK}
                  value={blockSize}
                  onChange={(e) => setBlockSize(Number(e.target.value))}
                />
              </div>
            </label>
            <p className="muted small">Match the thin white outline to one printed block's height.</p>
            <Loupe
              image={image}
              hoverStore={hoverStore}
              fallback={selSample && selSample.photoId === photo.id ? { x: selSample.x, y: selSample.y } : null}
              blockSize={blockSize}
              edges={photo.edges}
            />
            <label className="field">
              After each click, go
              <select value={order} onChange={(e) => setOrder(e.target.value as 'column' | 'row')}>
                <option value="column">down the column (one column faces the camera at a time)</option>
                <option value="row">across the row</option>
              </select>
            </label>
            <SampleDetails
              cal={cal}
              sel={sel}
              canShow={!!selSample && photos.some((p) => p.id === selSample.photoId)}
              onShow={onShow}
              onClear={clearSelected}
            />
          </aside>
        </div>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Chart</h2>
          <div className="button-row">
            <button type="button" onClick={exportCal} disabled={done === 0}>
              Export JSON
            </button>
            <FileButton accept=".json,application/json" onFiles={(f) => void importCal(f)}>
              Import JSON
            </FileButton>
            <button type="button" className="danger" onClick={() => void resetCal()} disabled={done === 0}>
              Clear all
            </button>
          </div>
        </div>
        <p className="muted small">
          Swatches show the white-corrected colors. The number between two blocks is their ΔE00: amber (under 5) or red (under 2.5)
          means the strip will have trouble telling those steps apart. Use Kit range to record the black box drawn around part of
          each row. Click a block to select it.
        </p>
        <ChartGrid cal={cal} selected={sel} onSelect={setSel} onKitRange={onKitRange} />
      </section>

      {/* A floating toast, so a message coming or going never shifts the photo under the pointer. */}
      {notice && (
        <div className={`toast ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          <span>{notice.text}</span>
          <button type="button" className="toast-close" onClick={() => setNotice(null)} aria-label="Dismiss message">
            ×
          </button>
        </div>
      )}
    </div>
  )
}
