/**
 * 安卓桌面小组件的数据。小组件由系统桌面绘制，读不到网页里的记录，
 * 所以应用把未来两周的“在看”排期算好交给原生端；之后到点翻页、
 * 换日和倒计时都由原生端自行完成，不需要应用在运行。
 * 快照只含番剧标题、集数和时刻，不含账号与令牌。
 */
import type { Settings, Show, Tracking } from '../types'
import { displayName, t, wdFull } from './i18n'
import { airedEps } from './progress'
import { epTime, occurrencesBetween, totalEps } from './schedule'
import { hexRgb, themeDefinition, type ThemeId } from './themes'
import { DAY_MS, displayTz, lateNightRef, partsInZone, startOfDayInstant } from './time'

const HORIZON_DAYS = 14
const MAX_SHOWS = 120

export interface WidgetAiring { t: number; ep: number; end: number; /** 只知道在哪一天，不知道时刻 */ day?: true }
export interface WidgetShow {
  id: number; title: string; cover?: string
  watched: number; aired: number; airedAt: number; next: WidgetAiring[]
}
export interface WidgetColors { bg: string; card: string; fg: string; sub: string; accent: string; onAccent: string }
export interface WidgetSnapshot {
  version: 1
  /** 空字符串 = 跟随手机时区 */
  zone: string
  cutoff: number
  system: boolean
  light: WidgetColors
  dark: WidgetColors
  text: Record<string, string>
  weekdays: string[]
  shows: WidgetShow[]
}
/** 在小组件上点了“看完”，等应用写入记录 */
export interface WidgetTick { id: number; from: number; to: number }

type Rgb = [number, number, number]
const toHex = (rgb: Rgb) => '#' + rgb.map(x => Math.round(x).toString(16).padStart(2, '0')).join('')
const mix = (a: Rgb, b: Rgb, part: number) => a.map((x, i) => x + (b[i] - x) * part) as Rgb
const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map(x => { const c = x / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(hexRgb(a)), luminance(hexRgb(b))].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

/** 主题只有三种基色；其余由它们混合得出，小字保证看得清。 */
export function widgetColors(theme: ThemeId): WidgetColors {
  const def = themeDefinition(theme)
  const bg = hexRgb(def.background), fg = hexRgb(def.foreground)
  const card = mix(bg, fg, 0.07)
  const readable = (color: Rgb) => {
    for (let part = 0; part < 1; part += 0.1) {
      const next = toHex(mix(color, def.dark ? [255, 255, 255] : [0, 0, 0], part))
      if (contrast(next, toHex(card)) >= 4.5) return next
    }
    return toHex(fg)
  }
  const accent = readable(hexRgb(def.accent))
  return {
    bg: toHex(bg), card: toHex(card), fg: readable(fg), sub: readable(mix(fg, bg, 0.35)), accent,
    onAccent: contrast(accent, '#ffffff') >= contrast(accent, '#000000') ? '#ffffff' : '#000000',
  }
}

function airings(show: Show, settings: Settings, now: number): WidgetAiring[] {
  if (epTime(show, 1) === null && show.airWeekdayJst) {
    // 与每日提醒相同：推不出时刻时，按 Bangumi 的日本星期归到那一天。
    const tz = displayTz(settings), today = startOfDayInstant(lateNightRef(now, settings), tz)
    return Array.from({ length: HORIZON_DAYS + 1 }, (_, i) => today + i * DAY_MS + DAY_MS / 2)
      .filter(noon => partsInZone(noon, 'Asia/Tokyo').wd === show.airWeekdayJst)
      .map(noon => ({ t: noon, ep: 0, end: 0, day: true }))
  }
  return occurrencesBetween(show, now + 1, now + HORIZON_DAYS * DAY_MS).map(x => ({ t: x.t, ep: x.ep, end: x.epEnd }))
}

/** now 只影响窗口起点；原生端会用 next 推进到它绘制的那一刻。 */
export function buildWidgetSnapshot(shows: Show[], tracking: Tracking, settings: Settings, now: number): WidgetSnapshot {
  const system = settings.themeMode === 'system'
  const rows = shows.filter(show => tracking.status[show.id] === 'watching').map((show): WidgetShow => {
    const watched = Math.max(0, tracking.watched[show.id] ?? 0)
    const total = totalEps(show)
    // 放送进度推不出来时当作没有欠集，避免在桌面上误报。
    const aired = airedEps(show, now) ?? watched
    return {
      id: show.id, title: displayName(show).slice(0, 120), ...(show.image ? { cover: show.image } : {}),
      watched: total ? Math.min(watched, total) : watched, aired,
      airedAt: aired > 0 ? epTime(show, aired) ?? 0 : 0,
      next: airings(show, settings, now),
    }
  }).filter(show => show.next.length || show.aired > show.watched)
    .sort((a, b) => (a.next[0]?.t ?? Infinity) - (b.next[0]?.t ?? Infinity) || b.airedAt - a.airedAt)
    .slice(0, MAX_SHOWS)
  return {
    version: 1, zone: settings.tzMode === 'jst' ? 'Asia/Tokyo' : '', cutoff: settings.lateNightCutoff, system,
    light: widgetColors(system ? 'light' : settings.theme), dark: widgetColors(system ? 'bgm-dark' : settings.theme),
    weekdays: [1, 2, 3, 4, 5, 6, 7].map(wdFull),
    text: {
      title: t('追番提醒'), today: t('今天'), tomorrow: t('明天'), yesterday: t('昨天'),
      episode: t('第 {n} 集'), episodes: t('第 {a}-{b} 集'), unknown: t('时间未定'),
      behind: t('待看 {n} 集'), more: t('还有 {n} 集'), done: t('已看完'),
      next: t('下一集'), ready: t('可以看了'), left: t('还有 {time}'), days: t('{n} 天后'),
      mark: t('看完第 {n} 集'), undo: t('撤销'), previous: t('上一页'), following: t('下一页'),
      stale: t('请打开应用更新排期'),
      empty: tracking && Object.values(tracking.status).includes('watching')
        ? t('都看完了，未来两周没有新的更新。') : t('还没有“在看”的番剧，点这里去添加。'),
    },
    shows: rows,
  }
}

/** 原生端记下的点击 → 应用要写入的进度。应用里已经更新过的，以应用为准。 */
export function widgetTickTarget(tick: WidgetTick, tracking: Tracking): number | null {
  if (![tick?.id, tick?.from, tick?.to].every(Number.isSafeInteger) || tick.to <= tick.from) return null
  const current = tracking.watched[tick.id] ?? 0
  return tracking.status[tick.id] === 'watching' && current >= tick.from && current < tick.to ? tick.to : null
}

/** 最先会显示的封面 */
export function widgetCoverUrls(snapshot: string): string[] {
  const { shows } = JSON.parse(snapshot) as WidgetSnapshot
  return shows.slice(0, 30).flatMap(show => show.cover ?? [])
}

/** 交出快照并领取小组件上的点击；settled 是上次领取后已经写入记录的。 */
export async function publishWidget(snapshot: string, settled: WidgetTick[]): Promise<WidgetTick[]> {
  const { invoke } = await import('@tauri-apps/api/core')
  const ticks = await invoke<WidgetTick[]>('android_widget_publish', { snapshot, settled })
  return Array.isArray(ticks) ? ticks : []
}

/** 请桌面弹出“添加小组件”；桌面不支持时返回 false。 */
export async function pinWidget(): Promise<boolean> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<boolean>('android_widget_pin')
}
