import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Show, Tracking } from '../types'
import { planAndroidReminders, scheduleAndroidReminders } from './androidReminders'
import { reminderHistory } from './reminderHistory'
import { DEFAULT_SETTINGS } from './store'
import { mockStorage } from './testStorage'

interface Sent { id: number; title: string; body: string; largeBody?: string; schedule: { at: { date: string } }; extra: Record<string, unknown> }
let granted: boolean
let saved: Map<number, Sent>
let sent: Sent[]
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: async () => granted,
  pending: async () => [...saved.values()],
  cancel: async (ids: number[]) => { ids.forEach(id => saved.delete(id)) },
  createChannel: async () => {},
  Importance: { Default: 3 },
}))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (command: string, args: { notifications: Sent[] }) => {
    expect(command).toBe('plugin:notification|batch')
    for (const x of args.notifications) { saved.set(x.id, x); sent.push(x) }
  },
}))

const at = Date.now() + 3600_000
const show = (id: number): Show => ({ id, nameJp: `T${id}`, nameCn: `番剧${id}`, begin: at, periodDays: 7, epsTotal: 1, sites: [], fromCalendar: true })
const tracking: Tracking = { status: { 1: 'watching', 2: 'watching' }, watched: {}, rates: {}, memos: {} }
const settings = { ...DEFAULT_SETTINGS, tzMode: 'jst' as const, episodeReminderEnabled: true, episodeReminderMode: 'before' as const, episodeReminderOffset: 10 }

beforeEach(() => { mockStorage(); granted = true; saved = new Map(); sent = [] })
afterEach(() => vi.unstubAllGlobals())

describe('Android reminder scheduling', () => {
  it('registers alarms again on every return to the app, but writes history once', async () => {
    for (let i = 0; i < 3; i++) expect(await scheduleAndroidReminders([show(1)], tracking, settings, Date.now(), true)).toBe(1)
    expect(sent).toHaveLength(3)
    expect(reminderHistory()).toHaveLength(1)
  })

  it('passes every line to the expanded notification', async () => {
    const daily = new Date(at + 9 * 3600_000 + 60_000).toISOString().slice(11, 16)
    await scheduleAndroidReminders([show(1), show(2)], tracking, { ...settings, episodeReminderEnabled: false, lateNightCutoff: 0, watchingReminderEnabled: true, watchingReminderTime: daily }, Date.now(), true)
    const digest = sent.find(x => x.body.includes('番剧1') && x.body.includes('番剧2'))
    expect(digest?.body.split('\n')).toHaveLength(2)
    expect(digest?.largeBody).toBe(digest?.body)
  })

  it('tells a missing permission apart from having nothing to schedule', async () => {
    expect(await scheduleAndroidReminders([], tracking, settings, Date.now())).toBe(0)
    granted = false
    expect(await scheduleAndroidReminders([show(1)], tracking, settings, Date.now())).toBeNull()
    expect(sent).toHaveLength(0)
  })

  it('limits how late a missed reminder may still appear after a restart', () => {
    const noon = Date.parse('2026-12-20T03:00:00Z') // 12:00 JST
    const evening = { ...show(1), begin: Date.parse('2026-12-20T16:30:00Z') } // 25:30 JST
    const plans = planAndroidReminders([evening], tracking, { ...settings, lateNightCutoff: 4, watchingReminderEnabled: true, watchingReminderTime: '20:00' }, noon)
    expect(plans.map(x => [x.payload.trigger, new Date(x.at).toISOString(), new Date(x.expiresAt).toISOString()])).toEqual([
      ['daily', '2026-12-20T11:00:00.000Z', '2026-12-20T19:00:00.000Z'], // until 28:00, the end of that day
      ['episode', '2026-12-20T16:20:00.000Z', '2026-12-20T17:30:00.000Z'], // until an hour after it aired
    ])
  })
})
