import { describe, expect, it } from 'vitest'
import { buildIcs } from './ics'
import { DAY_MS } from './time'
import type { Show, Tracking } from '../types'

const now = Date.parse('2026-12-21T00:00:00Z'), at = now + 3600_000
const show: Show = { id: 1, nameJp: 'a', nameCn: '测试番', begin: at - 9 * 7 * DAY_MS, periodDays: 7, epsTotal: 12, sites: [], fromCalendar: true }
const tracking = (...ids: number[]): Tracking => ({ status: Object.fromEntries(ids.map(id => [id, 'watching' as const])), watched: {}, rates: {}, memos: {} })
const unfold = (ics: string) => ics.replace(/\r\n /g, '').split('\r\n')
const events = (ics: string) => unfold(ics).join('\n').split('BEGIN:VEVENT\n').slice(1).map(x => Object.fromEntries(x.split('\n').map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)])))

describe('calendar export', () => {
  it('lists each remaining episode at its own time, without a weekly rule', () => {
    const ics = buildIcs([show], tracking(1), now)
    expect(events(ics).map(e => [e.UID, e.DTSTART, e.SUMMARY])).toEqual([
      ['btt-1-10@bangumi-timetable', '20261221T010000Z', '测试番 第 10 集'],
      ['btt-1-11@bangumi-timetable', '20261228T010000Z', '测试番 第 11 集'],
      ['btt-1-12@bangumi-timetable', '20270104T010000Z', '测试番 第 12 集'],
    ])
    expect(ics).not.toContain('RRULE'); expect(events(ics)[0].DTSTAMP).toBe('20261221T000000Z')
  })
  it('follows delays, batches and daily shows', () => {
    const late = { ...show, airFix: { epDates: { 11: new Date(at + 21 * DAY_MS).toISOString(), 12: new Date(at + 28 * DAY_MS).toISOString() } } }
    expect(events(buildIcs([late], tracking(1), now)).map(e => e.DTSTART)).toEqual(['20261221T010000Z', '20270111T010000Z', '20270118T010000Z'])
    const batch = { ...show, begin: at, periodDays: 0 }
    expect(events(buildIcs([batch], tracking(1), now)).map(e => [e.DTSTART, e.SUMMARY])).toEqual([['20261221T010000Z', '测试番 第 1-12 集']])
    const daily = { ...show, begin: at, periodDays: 1, epsTotal: 3 }
    expect(events(buildIcs([daily], tracking(1), now)).map(e => e.DTSTART)).toEqual(['20261221T010000Z', '20261222T010000Z', '20261223T010000Z'])
  })
  it('stops after 13 weeks when the number of episodes is unknown', () => {
    expect(events(buildIcs([{ ...show, epsTotal: undefined }], tracking(1), now))).toHaveLength(13)
  })
  it('skips shows that are finished or not followed', () => {
    expect(events(buildIcs([show, { ...show, id: 2 }, { ...show, id: 3, begin: at - 30 * 7 * DAY_MS }], tracking(1, 3), now)).every(e => e.UID.startsWith('btt-1-'))).toBe(true)
  })
  it('escapes text and folds long lines without splitting characters', () => {
    const ics = buildIcs([{ ...show, nameCn: '很长的番名，'.repeat(12) + 'a,b;c\\d\n换行' }], tracking(1), now)
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    expect(events(ics)[0].SUMMARY).toContain('a\\,b\\;c\\\\d\\n换行 第 10 集')
    expect(ics).not.toContain('\uFFFD'); expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
  })
})
