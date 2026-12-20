import type { AirSlot, Settings, Show } from '../types'
import { seasonLabel, t } from './i18n'

export const JST = 'Asia/Tokyo'
export const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone

export const displayTz = (s: Settings) => (s.tzMode === 'jst' ? JST : LOCAL_TZ)

export const WEEKDAY_CN = ['', '一', '二', '三', '四', '五', '六', '日']
export const DAY_MS = 86400_000

export interface ZParts {
  y: number
  mo: number
  d: number
  hh: number
  mm: number
  wd: number // ISO 1..7
}

const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }
const fmtCache = new Map<string, Intl.DateTimeFormat>()

function zoneFmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    })
    fmtCache.set(tz, f)
  }
  return f
}

export function partsInZone(t: number, tz: string): ZParts {
  const parts: Record<string, string> = {}
  for (const p of zoneFmt(tz).formatToParts(new Date(t))) parts[p.type] = p.value
  return {
    y: +parts.year,
    mo: +parts.month,
    d: +parts.day,
    hh: +parts.hour,
    mm: +parts.minute,
    wd: WD[parts.weekday],
  }
}

export const pad = (n: number) => String(n).padStart(2, '0')

/**
 * 深夜表记的"参照现在":日期要到凌晨 cutoff 点才翻页。
 * 所有"今天是哪天 / 本周是哪周"的归属判断都应使用它,
 * 否则 0:00~cutoff 之间当前时刻(24+ 表记)会落在"昨天"列里。
 */
export const lateNightRef = (now: number, settings: Settings) => now - settings.lateNightCutoff * 3600_000

/**
 * 实播时刻(按集号排序)末三集里,至少出现两次的周期内相位;取最近一次的时刻。
 * 一次性的特番/休播不构成节奏;同刻放出的多集只算一次。
 */
export function recordedPhase(times: number[], pm: number): number | undefined {
  const last = times.slice(-3)
  for (let i = last.length - 1; i > 0; i--) for (let j = i - 1; j >= 0; j--) {
    const gap = last[i] - last[j]
    if (gap > pm / 2 && Math.abs(gap - Math.round(gap / pm) * pm) <= 30 * 60_000) return last[i]
  }
  return undefined
}

/**
 * 实播时刻作为格位依据。bangumi-data 的 begin 时刻可能是占位值(如光美
 * 01:00 JST,真实 08:30),有逐集实播记录时应以实播为准。
 * 形成节奏的与 schedule.ts 推算下一集用同一条规则;只有零散记录时,
 * 只在它就是本期这一集时采用,过后回到常规时刻。归档季不传 ref,取末集。
 */
function recordedSlotBase(show: Show, ref?: number): number | undefined {
  const m = show.airFix?.epDates
  if (!m) return undefined
  const ts = Object.keys(m)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b)
    .map((ep) => Date.parse(m[String(ep)]))
    .filter((t) => !Number.isNaN(t))
  if (!ts.length) return undefined
  const pm = show.periodDays * DAY_MS
  const last = ts[ts.length - 1]
  if (show.broadcastAt === undefined || show.broadcastAt <= last) {
    const phase = recordedPhase(ts, pm)
    if (phase !== undefined) return phase
  }
  if (ref === undefined) return last
  const current = ts.filter((t) => t > ref - pm && t < ref + pm)
  return current.sort((a, b) => Math.abs(a - ref) - Math.abs(b - ref))[0]
}

/** 计算某番在展示时区下的课表格位置(锚点校正 > 实播 > broadcast 锚点 > begin,与 schedule.ts 的推算一致)。
 *  ref = 参考时刻(通常传 now),用于判断零散的实播记录是否属于本期;归档季不传。 */
export function slotFor(show: Show, settings: Settings, ref?: number): AirSlot {
  const tz = displayTz(settings)
  const anchorT = show.airFix?.anchorAt ? Date.parse(show.airFix.anchorAt) : NaN
  const slotBase =
    Number.isNaN(anchorT) ? (recordedSlotBase(show, ref) ?? show.broadcastAt ?? (show.timePending ? undefined : show.begin)) : anchorT
  if (slotBase && show.periodDays === 7) {
    const p = partsInZone(slotBase, tz)
    let day = p.wd
    let minutes = p.hh * 60 + p.mm
    if (p.hh < settings.lateNightCutoff) {
      minutes += 1440
      day = day === 1 ? 7 : day - 1
    }
    return {
      show,
      day,
      minutes,
      label: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`,
      known: true,
    }
  }
  // 无精确时间:退回 calendar API 的 JST 周几(本地模式下可能偏一天,但无从校正)
  return { show, day: show.airWeekdayJst ?? 0, minutes: -1, label: '未定', known: false }
}

/** 展示时区下今日 0 点的时刻 */
export function startOfDayInstant(now: number, tz: string): number {
  const p = partsInZone(now, tz)
  const d = new Date(now)
  return now - (p.hh * 60 + p.mm) * 60_000 - d.getSeconds() * 1000 - d.getMilliseconds()
}

/** 展示时区下本周起点(周起始日 0 点)的时刻 */
export function startOfWeekInstant(now: number, tz: string, weekStart: 1 | 7): number {
  const p = partsInZone(now, tz)
  const diff = weekStart === 1 ? p.wd - 1 : p.wd % 7
  return startOfDayInstant(now, tz) - diff * DAY_MS
}

/** "3 小时后" / "昨天" 之类的相对时间 */
export function relTime(at: number, now: number): string {
  const diff = at - now
  const abs = Math.abs(diff)
  const later = diff >= 0
  if (abs < 60_000) return later ? t('马上') : t('刚刚')
  if (abs < 3600_000) return t(later ? '{n} 分钟后' : '{n} 分钟前', { n: Math.round(abs / 60_000) })
  if (abs < DAY_MS) return t(later ? '{n} 小时后' : '{n} 小时前', { n: Math.round(abs / 3600_000) })
  return t(later ? '{n} 天后' : '{n} 天前', { n: Math.round(abs / DAY_MS) })
}

/** 当前季度,如 { yyyymm: '202607', label: '2026年7月' } */
export function currentSeason(now: number) {
  const p = partsInZone(now, JST)
  const startMonth = Math.floor((p.mo - 1) / 3) * 3 + 1
  return { yyyymm: `${p.y}${pad(startMonth)}`, label: seasonLabel(p.y, startMonth) }
}

/** 当季季度起点(JST 当季首月 1 日 0 点)的时刻 */
export function seasonStartInstant(now: number): number {
  const p = partsInZone(now, JST)
  const startMonth = Math.floor((p.mo - 1) / 3) * 3 + 1
  return Date.UTC(p.y, startMonth - 1, 1) - 9 * 3600_000
}

/**
 * 上季续播:开播早于所选季度起点 20 天以上(留出提前首播的容差)。
 * 无精确开播时间的按新番处理。
 */
export function isCarryOver(show: Show, seasonStart: number): boolean {
  if (!show.begin) return false
  return show.begin < seasonStart - 20 * DAY_MS
}

export function dayOrder(weekStart: 1 | 7): number[] {
  return weekStart === 1 ? [1, 2, 3, 4, 5, 6, 7] : [7, 1, 2, 3, 4, 5, 6]
}
