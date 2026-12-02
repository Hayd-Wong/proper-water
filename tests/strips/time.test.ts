import { describe, expect, it } from 'vitest'
import { dayOf, formatDay, formatShortDay, formatTime, isDay, localDateTime, localSeconds, takenAtFor } from '../../src/strips/time'

describe('capture time and test day', () => {
  it('writes a timestamp as local date-time', () => {
    expect(localDateTime(new Date(2026, 10, 18, 9, 41, 5).getTime())).toBe('2026-11-18T09:41:05')
    expect(localDateTime(new Date(2026, 0, 2, 0, 0, 0).getTime())).toBe('2026-01-02T00:00:00')
  })

  it("prefers the photo's own capture time over the file date", () => {
    const fileMs = new Date(2026, 11, 2, 12, 0, 0).getTime()
    expect(takenAtFor({ local: '2026-11-18T09:41:05', offset: '-05:00' }, fileMs)).toEqual({
      local: '2026-11-18T09:41:05',
      offset: '-05:00',
      source: 'exif',
    })
    expect(takenAtFor(null, fileMs)).toEqual({ local: '2026-12-02T12:00:00', offset: null, source: 'file' })
  })

  it('measures the time between two local date-times', () => {
    expect(localSeconds('2026-11-23T13:32:38') - localSeconds('2026-11-23T13:32:37')).toBe(1)
    expect(localSeconds('2026-11-24T00:00:05') - localSeconds('2026-11-23T23:59:50')).toBe(15)
    // The clocks-back night: still the plain difference of the written times.
    expect(localSeconds('2026-11-01T02:00:00') - localSeconds('2026-11-01T01:00:00')).toBe(3600)
    expect(localSeconds('nonsense')).toBeNaN()
  })

  it('takes the test day from the local date', () => {
    expect(dayOf('2026-11-18T23:59:59')).toBe('2026-11-18')
    expect(isDay('2026-11-18')).toBe(true)
    expect(isDay('2026-11-18T00:00')).toBe(false)
  })

  it('formats days and times for people', () => {
    expect(formatDay('2026-11-18')).toMatch(/18/)
    expect(formatDay('2026-11-18')).toMatch(/2026/)
    expect(formatDay('2026-11-18', false)).not.toMatch(/2026/)
    expect(formatShortDay('2026-11-18')).toMatch(/18/)
    expect(formatShortDay('2026-11-18').length).toBeLessThan(formatDay('2026-11-18', false).length)
    expect(formatTime('2026-11-18T09:41:05')).toMatch(/9:41/)
    expect(formatTime('nonsense')).toBe('')
  })
})
