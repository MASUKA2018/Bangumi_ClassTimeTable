import { exportTextFile } from './exportFile'
import { displayName, t } from './i18n'
import type { Show, Tracking } from '../types'
import { occurrencesBetween, totalEps } from './schedule'
import { DAY_MS, pad } from './time'

/** 总集数未知时只排到这么久以后,不臆测完结时间 */
const UNKNOWN_DAYS = 13 * 7
const MAX_EVENTS = 400

const stamp = (at: number) => {
  const d = new Date(at)
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
}
const text = (value: string) => value.replace(/[,;\\]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n')

/** RFC 5545:每行不超过 75 字节,续行以空格开头;不拆开多字节字符 */
function fold(line: string): string {
  const encoder = new TextEncoder()
  const rows: string[] = []
  let row = '', size = 0
  for (const char of line) {
    const bytes = encoder.encode(char).length
    if (size + bytes > 75) { rows.push(row); row = ' '; size = 1 }
    row += char; size += bytes
  }
  return [...rows, row].join('\r\n')
}

/**
 * 只导出自己在追(想看+在看)的番的更新日历 —— 同类 ICS 项目都是全量导出。
 * 逐集写出实际时刻,延期、停播、整批放出和日更都与课表一致;
 * UID 按集固定,重新导入时更新原有日程而不是再添一份。
 */
export function buildIcs(shows: Show[], tracking: Tracking, now: number): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//bangumi-timetable//CN',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:我的番组课表',
  ]

  for (const show of shows) {
    const st = tracking.status[show.id]
    if (st !== 'wish' && st !== 'watching') continue
    const days = totalEps(show) ? 366 : UNKNOWN_DAYS
    for (const o of occurrencesBetween(show, now, now + days * DAY_MS).slice(0, MAX_EVENTS)) {
      const episode = o.epEnd > o.ep ? t('第 {a}-{b} 集', { a: o.ep, b: o.epEnd }) : t('第 {n} 集', { n: o.ep })
      lines.push(
        'BEGIN:VEVENT',
        `UID:btt-${show.id}-${o.ep}@bangumi-timetable`,
        `DTSTAMP:${stamp(now)}`,
        `DTSTART:${stamp(o.t)}`,
        'DURATION:PT30M',
        `SUMMARY:${text(`${displayName(show)} ${episode}`)}`,
        `DESCRIPTION:https://bgm.tv/subject/${show.id}`,
        'END:VEVENT',
      )
    }
  }

  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

export async function downloadIcs(content: string) {
  await exportTextFile('bangumi-timetable.ics',content,'text/calendar')
}
