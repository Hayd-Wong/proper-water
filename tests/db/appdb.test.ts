import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { CHART } from '../../src/chart/definition'
import { emptyCalibration, progress, withBlock, withKitRange } from '../../src/calibration/calibration'
import { clearCalibration, devDbName, readCalibration, replaceCalibration, updateCalibration } from '../../src/db/appdb'
import { fakeSample } from '../helpers'

afterEach(async () => {
  await clearCalibration()
})

describe('calibration storage', () => {
  it('starts with an empty calibration', async () => {
    expect(progress(await readCalibration())).toEqual({ done: 0, total: 97 })
  })

  it('keeps every sample when several saves land at once', async () => {
    const iron = CHART.findIndex((r) => r.key === 'iron')
    await Promise.all(
      CHART[iron].values.map((v, i) =>
        updateCalibration((c) => withBlock(c, { row: iron, index: i }, fakeSample(v, [80 - 5 * i, 10, 40]))),
      ),
    )
    await updateCalibration((c) => withKitRange(c, iron, { min: 0, max: 10 }))
    const cal = await readCalibration()
    expect(cal.rows[iron].blocks.map((b) => b?.lab[0])).toEqual([80, 75, 70, 65, 60, 55, 50, 45])
    expect(cal.rows[iron].kitRange).toEqual({ min: 0, max: 10 })
    expect(progress(cal).done).toBe(8)
  })

  it('replaces and clears the saved calibration', async () => {
    await replaceCalibration(withBlock(emptyCalibration(), { row: 0, index: 2 }, fakeSample(50, [60, 0, 0])))
    expect(progress(await readCalibration()).done).toBe(1)
    await clearCalibration()
    expect(progress(await readCalibration()).done).toBe(0)
  })
})

describe('devDbName', () => {
  it('opens a separate database only for a plain ?db= name', () => {
    expect(devDbName('?db=test')).toBe('proper-water-test')
    expect(devDbName('?x=1&db=step-4')).toBe('proper-water-step-4')
    expect(devDbName('')).toBeNull()
    expect(devDbName('?db=')).toBeNull()
    expect(devDbName('?db=../other')).toBeNull()
  })
})
