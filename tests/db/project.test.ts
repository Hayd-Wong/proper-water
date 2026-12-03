import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { emptyCalibration, withBlock, withKitRange } from '../../src/calibration/calibration'
import {
  applyProjectImport,
  db,
  exportProject,
  planProjectImport,
  readFountains,
  replaceCalibration,
  saveFountains,
} from '../../src/db/appdb'
import type { PadRecord, PhotoRow } from '../../src/db/db'
import { parseProject } from '../../src/results/project'
import type { StripLabels } from '../../src/strips/labels'
import type { PadReading } from '../../src/strips/pads'
import { fakeSample } from '../helpers'

const ID = (n: number) => n.toString(16).padStart(64, '0')
const THUMB = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])

function photo(n: number): PhotoRow {
  return {
    id: ID(n),
    kind: 'strip',
    name: `IMG_${3800 + n}.HEIC`,
    type: 'image/heic',
    size: 2_000_000,
    lastModified: 0,
    addedAt: '2026-12-02T15:00:00.000Z',
    width: 4284,
    height: 5712,
    sourceSpace: 'display-p3',
    blob: new Blob([new Uint8Array([n])], { type: 'image/heic' }),
    thumb: new Blob([THUMB], { type: 'image/jpeg' }),
    edges: null,
    blockSize: null,
    taken: { local: `2026-11-23T13:3${n}:00`, offset: '-05:00', source: 'exif' },
  }
}

function labels(n: number, patch: Partial<StripLabels> = {}): StripLabels {
  return { id: ID(n), fountain: 'F1', sampleType: 'first-draw', testDay: '2026-11-23', strip: n, ...patch }
}

function pads(n: number, updatedAt = '2026-12-02T16:00:00.000Z'): PadRecord {
  const reading = { lab: [90, 0, 10], labRaw: [80, 0, 8], linear: [0.7, 0.7, 0.7], white: [0.9, 0.9, 0.9], whiteSource: 'plastic', space: 'display-p3', pixels: 900, kept: 700, spread: 1, clipped: 0, warnings: ['white-plastic'] } as PadReading
  return {
    id: ID(n),
    ladder: { first: { x: 100, y: 100 }, last: { x: 120, y: 900 }, size: 40 },
    nudges: [],
    whitePoints: [],
    detection: null,
    edited: false,
    readings: Array.from({ length: 16 }, () => reading),
    updatedAt,
  }
}

async function clearAll() {
  await Promise.all([db.photos.clear(), db.labels.clear(), db.pads.clear(), db.settings.clear(), db.calibrations.clear()])
}

async function seed() {
  await db.photos.bulkPut([photo(1), photo(2)])
  await db.labels.bulkPut([labels(1), labels(2)])
  await db.pads.bulkPut([pads(1), pads(2)])
  await saveFountains([{ code: 'F1', building: 'Curry', note: '' }, { code: 'F7', building: 'Snell', note: '2nd floor' }])
  let cal = withBlock(emptyCalibration(), { row: 0, index: 0 }, fakeSample(0, [90, 0, 10]))
  cal = withKitRange(cal, 1, { min: 0, max: 3 })
  await replaceCalibration(cal)
}

afterEach(clearAll)

describe('project files', () => {
  it('carry strips, labels, pads, fountains and the calibration, with thumbnails but not the photos', async () => {
    await seed()
    const text = await exportProject('1.2.3')
    expect(text).not.toContain('"blob"')
    const file = parseProject(text)
    expect(file.app).toBe('Proper Water 1.2.3')
    expect(file.photos.map((p) => p.name)).toEqual(['IMG_3801.HEIC', 'IMG_3802.HEIC'])
    expect(file.photos[0].thumb).toBe(`data:image/jpeg;base64,${btoa(String.fromCharCode(...THUMB))}`)
    expect(file.labels).toHaveLength(2)
    expect(file.pads[0].readings).toHaveLength(16)
    expect(file.calibration?.rows[1].kitRange).toEqual({ min: 0, max: 3 })

    // Open it in an empty browser.
    await clearAll()
    const plan = await planProjectImport(file)
    expect(plan).toMatchObject({ added: 2, changed: 0, same: 0, calibration: 'new', newFountains: ['F7'] })
    const res = await applyProjectImport(plan, { replaceChanged: false, replaceCalibration: false })
    expect(res).toEqual({ added: 2, updated: 0, calibration: true, fountains: 1 })
    const row = (await db.photos.get(ID(1)))!
    expect(row.blob).toBeUndefined()
    expect(new Uint8Array(await row.thumb.arrayBuffer())).toEqual(THUMB)
    expect(row.thumb.type).toBe('image/jpeg')
    expect(await db.labels.get(ID(2))).toEqual(labels(2))
    expect((await db.pads.get(ID(1)))!.readings[0].lab).toEqual([90, 0, 10])
    expect((await readFountains()).map((f) => f.code)).toEqual(['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7'])
    expect((await db.calibrations.get('current'))!.cal.rows[0].blocks[0]?.lab).toEqual([90, 0, 10])

    // Opening the same file again changes nothing.
    const again = await planProjectImport(parseProject(text))
    expect(again).toMatchObject({ added: 0, changed: 0, same: 2, calibration: 'same', newFountains: [] })
  })

  it("keeps this browser's version of strips that differ unless asked, and merges fountains without overwriting", async () => {
    await seed()
    const file = parseProject(await exportProject())
    // Here, strip 1 gets relabeled and strip 2's pads re-measured after the file was saved.
    await db.labels.put(labels(1, { sampleType: 'flush' }))
    await db.pads.put(pads(2, '2026-12-03T09:00:00.000Z'))
    await saveFountains([{ code: 'F1', building: 'Curry Student Center', note: '' }])

    const plan = await planProjectImport(file)
    expect(plan).toMatchObject({ added: 0, changed: 2, same: 0 })
    expect((await applyProjectImport(plan, { replaceChanged: false, replaceCalibration: false })).updated).toBe(0)
    expect((await db.labels.get(ID(1)))!.sampleType).toBe('flush')
    // The local building stays; the file's new fountain comes in.
    const list = await readFountains()
    expect(list.find((f) => f.code === 'F1')!.building).toBe('Curry Student Center')
    expect(list.find((f) => f.code === 'F7')).toEqual({ code: 'F7', building: 'Snell', note: '2nd floor' })

    const res = await applyProjectImport(await planProjectImport(file), { replaceChanged: true, replaceCalibration: false })
    expect(res.updated).toBe(2)
    expect((await db.labels.get(ID(1)))!.sampleType).toBe('first-draw')
    expect((await db.pads.get(ID(2)))!.updatedAt).toBe('2026-12-02T16:00:00.000Z')
  })

  it('asks before replacing a different calibration', async () => {
    await seed()
    const file = parseProject(await exportProject())
    await replaceCalibration(withBlock(emptyCalibration(), { row: 0, index: 1 }, fakeSample(25, [80, 10, 30])))
    const plan = await planProjectImport(file)
    expect(plan.calibration).toBe('differs')
    expect((await applyProjectImport(plan, { replaceChanged: false, replaceCalibration: false })).calibration).toBe(false)
    expect((await db.calibrations.get('current'))!.cal.rows[0].blocks[1]).not.toBeNull()
    expect((await applyProjectImport(plan, { replaceChanged: false, replaceCalibration: true })).calibration).toBe(true)
    expect((await db.calibrations.get('current'))!.cal.rows[0].blocks[1]).toBeNull()
  })

  it('refuses files that are not project files, with a reason', () => {
    expect(() => parseProject('not json')).toThrow(/valid JSON/)
    expect(() => parseProject(JSON.stringify({ format: 'proper-water-calibration', version: 1, rows: [] }))).toThrow(/calibration file/)
    expect(() => parseProject(JSON.stringify({ format: 'proper-water-project', version: 2 }))).toThrow(/version 2/)
    expect(() => parseProject(JSON.stringify({ format: 'proper-water-project', version: 1, photos: [{ id: 'x' }], labels: [], pads: [] }))).toThrow(/damaged/)
  })
})
