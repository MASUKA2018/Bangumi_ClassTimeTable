import { afterEach, describe, expect, it } from 'vitest'
import type { Settings, Show, Tracking, WatchStatus } from '../types'
import { buildWidgetSnapshot, contrast, widgetColors, widgetTickTarget } from './androidWidget'
import { setLang } from './i18n'
import { DEFAULT_SETTINGS } from './store'
import { THEMES } from './themes'

const now = Date.parse('2026-12-20T03:00:00Z') // 周日 12:00 JST
const WEEK = 7 * 86400_000
const settings: Settings = { ...DEFAULT_SETTINGS, tzMode: 'jst', lang: 'zh-Hans' }
const show = (id: number, patch: Partial<Show> = {}): Show => ({
  id, nameCn: `番剧${id}`, nameJp: `アニメ${id}`, begin: now - 2 * WEEK + 3600_000, periodDays: 7, epsTotal: 12, sites: [], fromCalendar: true, ...patch,
})
const tracking = (status: Record<number, WatchStatus>, watched: Record<number, number> = {}): Tracking => ({ status, watched, rates: {}, memos: {} })
afterEach(() => setLang('zh-Hans'))

describe('Android home screen widget data', () => {
  it('lists only watched-list shows with their progress and the next two weeks', () => {
    const shows = [show(1), show(2), show(3)]
    const result = buildWidgetSnapshot(shows, tracking({ 1: 'watching', 2: 'paused' }, { 1: 1 }), settings, now).shows
    expect(result.map(x => x.id)).toEqual([1])
    expect(result[0]).toMatchObject({ title: '番剧1', watched: 1, aired: 2, airedAt: now - WEEK + 3600_000 })
    expect(result[0].next).toEqual([
      { t: now + 3600_000, ep: 3, end: 3 },
      { t: now + 3600_000 + WEEK, ep: 4, end: 4 },
    ])
  })

  it('keeps shows that only have a backlog, and drops finished ones without any', () => {
    const ended = { begin: now - 20 * WEEK, epsTotal: 12 }
    const shows = [show(1, ended), show(2, ended)]
    const result = buildWidgetSnapshot(shows, tracking({ 1: 'watching', 2: 'watching' }, { 1: 9, 2: 12 }), settings, now).shows
    expect(result).toMatchObject([{ id: 1, watched: 9, aired: 12, next: [] }])
  })

  it('never invents a backlog for shows whose schedule is unknown', () => {
    const unknown = show(1, { begin: undefined, airWeekdayJst: 3 })
    const [row] = buildWidgetSnapshot([unknown], tracking({ 1: 'watching' }, { 1: 5 }), settings, now).shows
    expect(row.aired).toBe(row.watched)
    expect(row.next.map(x => [new Date(x.t).toISOString(), x.ep, x.day])).toEqual([
      ['2026-12-23T03:00:00.000Z', 0, true], ['2026-12-30T03:00:00.000Z', 0, true],
    ])
  })

  it('carries whole batches and the app language, but no account data', () => {
    setLang('en')
    const batch = show(1, { nameEn: 'Batch', begin: now + 3600_000, periodDays: 0, epsTotal: 8 })
    const result = buildWidgetSnapshot([batch], tracking({ 1: 'watching' }), { ...settings, lang: 'en' }, now)
    expect(result.shows[0]).toMatchObject({ title: 'Batch', next: [{ ep: 1, end: 8 }] })
    expect(result.text.title).toBe('Anime reminders')
    expect(Object.values(result.text).every(x => !/[\u3400-\u9fff]/.test(x))).toBe(true)
    expect(Object.keys(result).sort()).toEqual(['cutoff', 'dark', 'light', 'shows', 'system', 'text', 'version', 'weekdays', 'zone'])
  })

  it('follows the theme and keeps small text readable in every theme', () => {
    expect(buildWidgetSnapshot([], tracking({}), { ...settings, themeMode: 'system' }, now)).toMatchObject({ system: true, light: widgetColors('light'), dark: widgetColors('bgm-dark') })
    for (const theme of THEMES) {
      const colors = widgetColors(theme.id)
      for (const key of ['fg', 'sub', 'accent'] as const) expect(contrast(colors[key], colors.card), `${theme.id} ${key}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(colors.accent, colors.onAccent), theme.id).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('applies each tap once and lets newer progress in the app win', () => {
    const tick = { id: 1, from: 2, to: 3 }
    expect(widgetTickTarget(tick, tracking({ 1: 'watching' }, { 1: 2 }))).toBe(3)
    expect(widgetTickTarget(tick, tracking({ 1: 'watching' }, { 1: 3 }))).toBeNull()
    expect(widgetTickTarget(tick, tracking({ 1: 'watching' }, { 1: 5 }))).toBeNull()
    expect(widgetTickTarget(tick, tracking({ 1: 'watching' }, { 1: 1 }))).toBeNull()
    expect(widgetTickTarget(tick, tracking({ 1: 'paused' }, { 1: 2 }))).toBeNull()
    expect(widgetTickTarget({ id: 1, from: 3, to: 3 }, tracking({ 1: 'watching' }, { 1: 2 }))).toBeNull()
  })
})
