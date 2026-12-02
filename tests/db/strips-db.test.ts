import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  addFountain,
  db,
  deleteFountain,
  labelPhotos,
  readFountains,
  removePhotos,
  renameFountain,
  resetTestDays,
  setStripNumbers,
  updateFountain,
} from '../../src/db/appdb'
import type { PhotoRow } from '../../src/db/db'
import { emptyLabels } from '../../src/strips/labels'

/** A stored strip photo (tiny stand-in file). */
function photo(id: string, takenLocal: string | null): PhotoRow {
  return {
    id,
    kind: 'strip',
    name: `${id}.jpg`,
    type: 'image/jpeg',
    size: 10,
    lastModified: 0,
    addedAt: '2026-12-02T15:00:00.000Z',
    width: 3024,
    height: 4032,
    sourceSpace: 'display-p3',
    blob: new Blob([new Uint8Array(10)]),
    thumb: new Blob([new Uint8Array(4)]),
    edges: null,
    blockSize: null,
    taken: takenLocal ? { local: takenLocal, offset: '-05:00', source: 'exif' } : null,
  }
}

afterEach(async () => {
  await Promise.all([db.photos.clear(), db.labels.clear(), db.settings.clear()])
})

describe('strip labels in the database', () => {
  it('labels several photos at once, keeping the fields not being changed', async () => {
    await db.labels.put({ ...emptyLabels('a', '2026-11-18'), strip: 3 })
    await labelPhotos(['a', 'b'], { fountain: 'F2', sampleType: 'flush' })
    const [a, b] = await db.labels.bulkGet(['a', 'b'])
    expect(a).toEqual({ id: 'a', fountain: 'F2', sampleType: 'flush', testDay: '2026-11-18', strip: 3 })
    expect(b).toEqual({ id: 'b', fountain: 'F2', sampleType: 'flush', testDay: null, strip: null })
  })

  it('sets strip numbers and resets test days to the day each photo was taken', async () => {
    await db.photos.bulkPut([photo('a', '2026-11-18T09:00:00'), photo('b', null)])
    await labelPhotos(['a', 'b'], { testDay: '2026-12-01' })
    await setStripNumbers(new Map([['a', 1], ['b', 2]]))
    await resetTestDays(['a', 'b'])
    const [a, b] = await db.labels.bulkGet(['a', 'b'])
    expect([a?.strip, a?.testDay]).toEqual([1, '2026-11-18'])
    // No capture time on record: the day stays as it was.
    expect([b?.strip, b?.testDay]).toEqual([2, '2026-12-01'])
  })

  it('removes labels along with their photos', async () => {
    await db.photos.bulkPut([photo('a', null), photo('b', null)])
    await labelPhotos(['a', 'b'], { fountain: 'F1' })
    await removePhotos(['a'])
    expect(await db.photos.count()).toBe(1)
    expect((await db.labels.toArray()).map((l) => l.id)).toEqual(['b'])
  })
})

describe('fountain list in the database', () => {
  it('starts as F1–F6 and saves buildings', async () => {
    expect((await readFountains()).map((f) => f.code)).toEqual(['F1', 'F2', 'F3', 'F4', 'F5', 'F6'])
    await updateFountain('F3', { building: 'Curry Student Center', note: '1st floor' })
    expect((await readFountains())[2]).toEqual({ code: 'F3', building: 'Curry Student Center', note: '1st floor' })
  })

  it('adds fountains with unique codes', async () => {
    await addFountain({ code: ' F7 ', building: 'ISEC', note: '' })
    expect((await readFountains()).at(-1)).toEqual({ code: 'F7', building: 'ISEC', note: '' })
    await expect(addFountain({ code: 'F7', building: '', note: '' })).rejects.toThrow(/already/)
  })

  it("renaming a code relabels that fountain's photos; a taken code is refused", async () => {
    await labelPhotos(['a', 'b', 'c'], { fountain: 'F2' })
    await labelPhotos(['c'], { fountain: 'F3' })
    await renameFountain('F2', 'Snell-1')
    expect((await readFountains())[1].code).toBe('Snell-1')
    expect((await db.labels.bulkGet(['a', 'b', 'c'])).map((l) => l?.fountain)).toEqual(['Snell-1', 'Snell-1', 'F3'])
    await expect(renameFountain('F3', 'Snell-1')).rejects.toThrow(/already/)
    expect((await db.labels.get('c'))?.fountain).toBe('F3')
  })

  it('deleting a fountain clears it from its photos', async () => {
    await labelPhotos(['a', 'b'], { fountain: 'F4', sampleType: 'flush' })
    expect(await deleteFountain('F4')).toBe(2)
    expect((await readFountains()).map((f) => f.code)).not.toContain('F4')
    expect((await db.labels.bulkGet(['a', 'b'])).map((l) => [l?.fountain, l?.sampleType])).toEqual([
      [null, 'flush'],
      [null, 'flush'],
    ])
  })
})
