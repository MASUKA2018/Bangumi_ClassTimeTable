import { describe, expect, it } from 'vitest'
import type { Show } from '../types'
import { DAY_MS, slotFor } from './time'
import { DEFAULT_SETTINGS } from './store'
import { airedCount, epTime, nextEpisode, occurrencesBetween } from './schedule'

// Actual P0D entry present in the affected 0.6.4 installation's public-data cache.
const at = Date.parse('2026-10-24T16:00:00Z')
const special: Show = {
  id: 551304, nameJp: 'わたしの幸せな結婚 特別篇', nameCn: '我的幸福婚姻 特别篇',
  begin: at, end: at, periodDays: 0, sites: [], fromCalendar: false,
}
const weekly: Show = { ...special, id: 1, periodDays: 7, end: undefined, epsTotal: 12 }

describe('one-off and batch broadcasts', () => {
  it('finishes after a cached P0D release with an unknown episode count (the runaway regression)', () => {
    expect(occurrencesBetween(special, at + DAY_MS, at + 30 * DAY_MS)).toEqual([])
    expect(nextEpisode(special, at + DAY_MS)).toBeNull()
    expect(airedCount(special, at + DAY_MS)).toBe(1)
    expect(epTime(special, 2)).toBeNull()
  })
  it('lists the one-off on its actual date, with no weekly repeats or phase shifting', () => {
    const show = { ...special, broadcastAt: at + 100 * DAY_MS }
    expect(occurrencesBetween(show, at - 1, at + DAY_MS)).toEqual([{ ep: 1, epEnd: 1, t: at }])
    expect(nextEpisode(show, at - 1)).toEqual({ ep: 1, epEnd: 1, t: at })
    expect(airedCount(show, at - 1)).toBe(0)
  })
  it('groups a known complete batch, preserving exact per-episode exceptions', () => {
    const show = { ...special, epsTotal: 12, airFix: { epDates: { 12: new Date(at + DAY_MS).toISOString() } } }
    expect(occurrencesBetween(show, at - 1, at + DAY_MS)).toEqual([
      { ep: 1, epEnd: 11, t: at }, { ep: 12, epEnd: 12, t: at + DAY_MS },
    ])
    expect(nextEpisode(show, at - 1)?.epEnd).toBe(11)
    expect(airedCount(show, at)).toBe(11)
  })
  it('supports a one-off anchor without inferring endless future episodes', () => {
    const show = { ...special, begin: undefined, airFix: { anchorEp: 4, anchorAt: new Date(at).toISOString() } }
    expect(occurrencesBetween(show, at - 1, at + 1)).toEqual([{ ep: 4, epEnd: 4, t: at }])
    expect(epTime(show, 5)).toBeNull()
    expect(occurrencesBetween(show, at + 1, at + DAY_MS)).toEqual([])
  })
})

describe('bounded computations for invalid external schedules', () => {
  it.each([NaN, Infinity, -1])('does not infer dates for invalid period %s, while retaining exact dates', periodDays => {
    const show = { ...special, periodDays, airFix: { epDates: { 2: new Date(at).toISOString() } } }
    expect(epTime(show, 1)).toBeNull()
    expect(occurrencesBetween(show, at - DAY_MS, at + DAY_MS)).toEqual([{ ep: 2, epEnd: 2, t: at }])
  })
  it('bounds tiny periods, huge finite batches and invalid episode numbers', () => {
    const show = { ...special, end: undefined, periodDays: 1e-8, epsTotal: undefined }
    const result = occurrencesBetween(show, at, at + DAY_MS)
    expect(result.length).toBeLessThanOrEqual(10_000)
    expect(result.every(o => Number.isFinite(o.t) && Number.isSafeInteger(o.ep))).toBe(true)
    const huge = { ...special, epsTotal: Number.MAX_SAFE_INTEGER }
    expect(nextEpisode(huge, at - 1)?.epEnd).toBe(10_000)
    expect(occurrencesBetween(huge, at - 1, at + 1)).toEqual([{ ep: 1, epEnd: 10_000, t: at }])
    const badFix = { ...special, airFix: { advanceEps: Infinity, anchorEp: Infinity } }
    expect(occurrencesBetween(badFix, at - 1, at + 1)).toEqual([{ ep: 1, epEnd: 1, t: at }])
    expect(epTime(special, Infinity)).toBeNull()
    expect(epTime(special, 1.5)).toBeNull()
    expect(occurrencesBetween(weekly, -Infinity, Infinity)).toEqual([])
  })
})

describe('normal repeating broadcasts', () => {
  it('preserves weekly dates, progress, next episodes and phase alignment', () => {
    expect(occurrencesBetween(weekly, at, at + 14 * DAY_MS)).toEqual([
      { ep: 1, epEnd: 1, t: at }, { ep: 2, epEnd: 2, t: at + 7 * DAY_MS }, { ep: 3, epEnd: 3, t: at + 14 * DAY_MS },
    ])
    expect(airedCount(weekly, at + DAY_MS)).toBe(1)
    expect(nextEpisode(weekly, at + DAY_MS)).toEqual({ ep: 2, epEnd: 2, t: at + 7 * DAY_MS })
    expect(epTime({ ...weekly, broadcastAt: at + DAY_MS }, 2)).toBe(at + 8 * DAY_MS)
  })
  it('keeps advance batches, return anchors and exact-date overrides in order', () => {
    const show = { ...weekly, airFix: { advanceEps: 3, anchorEp: 4, anchorAt: new Date(at + 7 * DAY_MS).toISOString(), epDates: { 5: new Date(at + 15 * DAY_MS).toISOString() } } }
    expect(occurrencesBetween(show, at, at + 15 * DAY_MS)).toEqual([
      { ep: 1, epEnd: 3, t: at }, { ep: 4, epEnd: 4, t: at + 7 * DAY_MS }, { ep: 5, epEnd: 5, t: at + 15 * DAY_MS },
    ])
    expect(nextEpisode(show, at - 1)).toEqual({ ep: 1, epEnd: 3, t: at })
    expect(airedCount(show, at)).toBe(3)
  })
})

describe('long series without linear scans', () => {
  it('counts beyond 500 episodes and never points nextEpisode into the past', () => {
    const show = { ...weekly, epsTotal: 1200 }
    expect(airedCount(show, at + 600 * 7 * DAY_MS)).toBe(601)
    expect(nextEpisode(show, at + 600 * 7 * DAY_MS)).toEqual({ep:602,epEnd:602,t:at + 601 * 7 * DAY_MS})
  })
  it('handles high-numbered anchors, batches and explicitly postponed trailing episodes', () => {
    const show = { ...weekly, epsTotal:1200, airFix:{ advanceEps:600, anchorEp:601, anchorAt:new Date(at + 7*DAY_MS).toISOString(), epDates:{602:new Date(at + 100*DAY_MS).toISOString()} } }
    expect(airedCount(show,at)).toBe(600)
    expect(airedCount(show,at+14*DAY_MS)).toBe(601)
    expect(airedCount(show,at+21*DAY_MS)).toBe(603)
  })
  it('agrees with actual per-episode dates across phase, batch, anchor and override combinations', () => {
    for (const periodDays of [0,1,7]) for (const fix of [undefined,{ advanceEps:3 },{anchorEp:4,anchorAt:new Date(at+9*DAY_MS).toISOString()},{epDates:{2:new Date(at+33*DAY_MS).toISOString(),9:new Date(at-DAY_MS).toISOString()}}]) {
      const show = {...weekly,periodDays,airFix:fix,broadcastAt:at+DAY_MS}
      for (let day=-2;day<100;day+=3) {
        const now=at+day*DAY_MS
        let expected=0
        for(let ep=1;ep<=12;ep++){const time=epTime(show,ep);if(time!==null && time<=now)expected=ep}
        expect(airedCount(show,now)).toBe(expected)
      }
    }
  })
})

describe('episodes after recorded broadcasts', () => {
  const W = 7 * DAY_MS
  const jst = (text: string) => Date.parse(`${text}:00+09:00`)
  const iso = (times: Record<number, string>) => Object.fromEntries(Object.entries(times).map(([ep, t]) => [ep, new Date(jst(t)).toISOString()]))
  const show = (begin: string, epDates: Record<number, string>, epsTotal?: number): Show => ({ ...weekly, begin: jst(begin), epsTotal, airFix: { epDates: iso(epDates) } })
  const settings = { ...DEFAULT_SETTINGS, tzMode: 'jst' as const, lateNightCutoff: 0 }
  const now = jst('2026-12-21T00:30')

  it('keeps the recorded weekly time instead of falling back to the first-broadcast time', () => {
    // 赛博朋克：边缘行者 2 — slot said Tue 16:00, next episode Tue 01:00.
    const edge = show('2026-10-20T01:00', { 1: '2026-10-20T16:00', 2: '2026-10-27T16:00', 3: '2026-11-03T16:00', 4: '2026-11-10T16:00', 5: '2026-11-17T16:00' }, 12)
    expect(airedCount(edge, now)).toBe(9)
    expect(nextEpisode(edge, now)).toEqual({ ep: 10, epEnd: 10, t: jst('2026-12-22T16:00') })
    expect(slotFor(edge, settings, now)).toMatchObject({ day: 2, label: '16:00' })
    // Long after the last record, too.
    expect(slotFor(edge, settings, now + 5 * W)).toMatchObject({ day: 2, label: '16:00' })
  })
  it('continues a run days ahead of the first-broadcast date without skipping a week', () => {
    const ahead = show('2026-10-02T23:30', { 10: '2026-11-29T23:30', 11: '2026-12-06T23:30', 12: '2026-12-13T23:30' })
    expect(epTime(ahead, 13)).toBe(jst('2026-12-20T23:30'))
    expect(nextEpisode(ahead, now)).toEqual({ ep: 14, epEnd: 14, t: jst('2026-12-27T23:30') })
  })
  it('returns to the usual time after one special broadcast', () => {
    const lens = show('2026-10-04T17:00', { 7: '2026-11-16T13:00', 8: '2026-11-23T13:00', 9: '2026-11-30T13:00', 10: '2026-12-06T23:00' }, 14)
    expect(epTime(lens, 11)).toBe(jst('2026-12-14T13:00'))
    expect(slotFor(lens, settings, now)).toMatchObject({ day: 1, label: '13:00' })
  })
  it('does not move later episodes because of a single record', () => {
    const once = show('2026-10-03T18:25', { 10: '2026-12-06T00:00' })
    expect(epTime(once, 11)).toBe(jst('2026-12-12T18:25'))
    expect(slotFor(once, settings, now)).toMatchObject({ day: 6, label: '18:25' })
    expect(slotFor(once, settings, jst('2026-12-06T09:00'))).toMatchObject({ day: 7, label: '00:00' })
    const premiere = show('2026-07-07T01:00', { 1: '2026-06-13T20:00' })
    expect(epTime(premiere, 2)).toBe(jst('2026-07-14T01:00'))
    expect(slotFor(premiere, settings, jst('2026-07-10T01:00'))).toMatchObject({ day: 2, label: '01:00' })
  })
  it('follows a broken run after a break, but not records older than a new time slot', () => {
    const late = show('2026-10-01T22:00', { 5: '2026-10-29T23:00', 6: '2026-11-05T23:00', 7: '2026-11-26T23:00' })
    expect(epTime(late, 8)).toBe(jst('2026-12-03T23:00'))
    const moved = { ...late, broadcastAt: jst('2026-12-05T18:00') }
    expect(epTime(moved, 8)! % W).toBe(jst('2026-12-05T18:00') % W)
    expect(slotFor(moved, settings, now)).toMatchObject({ day: 6, label: '18:00' })
  })
  it('fills gaps between records in order, never after the next record', () => {
    const gap = show('2026-10-03T23:00', { 6: '2026-11-08T12:00', 7: '2026-11-15T12:00', 11: '2026-12-13T12:00' })
    expect([8, 9, 10, 12].map(ep => epTime(gap, ep))).toEqual(['2026-11-22T12:00', '2026-11-29T12:00', '2026-12-06T12:00', '2026-12-20T12:00'].map(jst))
    const doubled = show('2026-10-03T23:00', { 1: '2026-10-04T12:00', 2: '2026-10-11T12:00', 6: '2026-10-25T12:00' })
    expect([3, 4, 5].map(ep => epTime(doubled, ep))).toEqual(['2026-10-18T12:00', '2026-10-25T12:00', '2026-10-25T12:00'].map(jst))
    expect(occurrencesBetween(doubled, jst('2026-10-24T00:00'), jst('2026-10-26T00:00'))).toEqual([{ ep: 4, epEnd: 6, t: jst('2026-10-25T12:00') }])
  })
  it('leaves a manual anchor and a one-off release alone', () => {
    const base = show('2026-10-03T23:00', { 1: '2026-10-04T12:00', 2: '2026-10-11T12:00' })
    const anchored = { ...base, airFix: { ...base.airFix, anchorEp: 4, anchorAt: new Date(jst('2026-10-27T20:00')).toISOString() } }
    expect(epTime(anchored, 3)).toBe(jst('2026-10-18T12:00'))
    expect(epTime(anchored, 5)).toBe(jst('2026-11-03T20:00'))
    expect(slotFor(anchored, settings, now)).toMatchObject({ day: 2, label: '20:00' })
    expect(epTime({ ...base, periodDays: 0, epsTotal: 12 }, 3)).toBe(base.begin)
  })
  it('gives the same times in the list, the progress and the next episode for every combination', () => {
    const day = (n: number) => new Date(at + n * DAY_MS).toISOString()
    const records: Record<number, string>[] = [{ 1: day(1), 2: day(8) }, { 2: day(5), 3: day(12), 6: day(33) }, { 3: day(13), 4: day(20), 5: day(45) }, { 1: day(-24), 2: day(-17), 9: day(20) }, { 4: day(30) }]
    for (const epDates of records) for (const extra of [{}, { advanceEps: 2 }, { anchorEp: 8, anchorAt: day(60) }]) for (const broadcastAt of [undefined, at + 2 * DAY_MS]) {
      const s: Show = { ...weekly, broadcastAt, airFix: { epDates, ...extra } }
      const times = Array.from({ length: 12 }, (_, i) => epTime(s, i + 1)!)
      for (let d = -30; d < 130; d += 2) {
        const t0 = at + d * DAY_MS + 3600_000
        const aired = times.reduce((n, t, i) => (t <= t0 ? i + 1 : n), 0)
        expect(airedCount(s, t0)).toBe(aired)
        expect(nextEpisode(s, t0)?.t ?? null).toBe(aired < 12 ? times[aired] : null)
        const listed = occurrencesBetween(s, t0, t0 + 9 * DAY_MS).flatMap(o => Array.from({ length: o.epEnd - o.ep + 1 }, (_, i) => [o.ep + i, o.t]))
        expect(listed.sort((a, b) => a[0] - b[0])).toEqual(times.map((t, i) => [i + 1, t]).filter(([, t]) => t >= t0 && t <= t0 + 9 * DAY_MS))
      }
    }
  })
})
