/**
 * 放送日程推导:线性周更 + AirFix 例外规则(整批先行 / 锚点回归)。
 * 所有视图与进度统计都从这里取"第 N 集什么时候播"。
 */

import type { Show } from '../types'
import { DAY_MS, recordedPhase } from './time'

/** 一次放出:ep..epEnd 集于 t 时刻(整批先行时 epEnd > ep) */
export interface Occurrence {
  ep: number
  epEnd: number
  t: number
}

// Remote data and old caches can contain P0D (a one-off/batch release).
// Never divide by that period, or let an untrusted range grow without a bound.
const MAX_RANGE_EPISODES = 10_000
const episodeNumber = (n: number | undefined): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
const periodMs = (s: Show) => Number.isFinite(s.periodDays) && s.periodDays >= 0
  ? s.periodDays * DAY_MS : NaN
const finiteTime = (t: number): number | null => Number.isFinite(t) ? t : null

function eachEpisode(lo: number, hi: number, visit: (ep: number) => void): void {
  if (!episodeNumber(lo) || !episodeNumber(hi) || hi < lo) return
  const end = Math.min(hi, lo + MAX_RANGE_EPISODES - 1)
  for (let ep = lo; ep <= end; ep++) visit(ep)
}

/**
 * 线性推导的相位对齐:begin 定集数,broadcast 锚点定"周几几点"。
 * 长篇换档后 bangumi-data 会更新 broadcast(柯南 begin=1996 年周一档,
 * 锚点=2009 年周六 18:00),把 begin 相位的推导时刻平移到锚点相位的最近时刻。
 */
function alignPhase(t: number, s: Show): number {
  const a = s.broadcastAt
  if (a === undefined || !Number.isFinite(a)) return t
  const pm = periodMs(s)
  if (!(pm > 0) || !Number.isFinite(pm)) return t
  return toPhase(t, a, pm)
}

/** 把 t 平移到与 phase 同相位的最近时刻 */
function toPhase(t: number, phase: number, pm: number): number {
  const d = (((phase - t) % pm) + pm) % pm // 0..pm
  return d <= pm / 2 ? t + d : t + d - pm
}

/** 一段由实播节奏推算的集:第 first 集于 at 播出,此后每周期一集,不晚于 cap(下一条实播记录) */
interface Run { first: number; last: number; at: number; cap: number }

/**
 * 实播记录之后的集。同一节奏至少出现两次才往后推(2026-12 回测:247 次里 245 次延续;
 * 只出现一次的 55 次里只有 36 次),否则仍按 begin 线性推导。
 * 换档锚点(broadcastAt)晚于记录时,记录已过时,不再沿用。
 */
function recordedRuns(s: Show): Run[] {
  const pm = periodMs(s)
  if (!(pm > 0) || !Number.isFinite(pm)) return []
  const eps = epDateKeys(s).filter(ep => epDateOf(s, ep) !== null).sort((a, b) => a - b)
  const runs: Run[] = []
  eps.forEach((ep, i) => {
    const next = eps[i + 1]
    if (next === ep + 1) return
    const at = epDateOf(s, ep)!
    const phase = recordedPhase(eps.slice(0, i + 1).map(x => epDateOf(s, x)!), pm)
    if (phase === undefined || (s.broadcastAt !== undefined && s.broadcastAt > at)) return
    runs.push({ first: ep + 1, last: next === undefined ? Infinity : next - 1, at: toPhase(at + pm, phase, pm),
      cap: next === undefined ? Infinity : Math.max(at, epDateOf(s, next)!) })
  })
  return runs
}

const parseAt = (iso: string | undefined): number | null => {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : t
}

/** 总集数(校正优先) */
export function totalEps(s: Show): number | undefined {
  return episodeNumber(s.airFix?.eps) ? s.airFix.eps : episodeNumber(s.epsTotal) ? s.epsTotal : undefined
}

/** 整批先行的放出时刻(有 advanceEps 时) */
function advanceAt(s: Show): number | null {
  if (!episodeNumber(s.airFix?.advanceEps)) return null
  return parseAt(s.airFix.advanceAt) ?? (s.begin === undefined ? null : finiteTime(s.begin))
}

/** 第 ep 集的播出时刻;无法推导返回 null */
export function epTime(s: Show, ep: number): number | null {
  if (!episodeNumber(ep)) return null
  const exact = epDateOf(s, ep)
  if (exact !== null) return exact
  const f = s.airFix
  if (episodeNumber(f?.advanceEps) && ep <= f.advanceEps) return advanceAt(s)
  const pm = periodMs(s)
  if (episodeNumber(f?.anchorEp) && ep >= f.anchorEp) {
    const at = parseAt(f.anchorAt)
    if (at !== null) {
      if (ep === f.anchorEp) return at
      if (pm === 0) return ep <= (totalEps(s) ?? f.anchorEp) ? at : null
      return pm > 0 ? finiteTime(at + (ep - f.anchorEp) * pm) : null
    }
  }
  const run = recordedRuns(s).find(r => ep >= r.first && ep <= r.last)
  if (run) return finiteTime(Math.min(run.cap, run.at + (ep - run.first) * pm))
  if (s.begin && !s.timePending) {
    if (pm === 0) return ep <= (totalEps(s) ?? 1) ? finiteTime(s.begin) : null
    if (pm > 0) return finiteTime(alignPhase(s.begin + (ep - 1) * pm, s))
  }
  return null
}

/** 指定集的精确时刻覆盖(bgm.wiki 同步/人工校正),最高优先 */
function epDateOf(s: Show, ep: number): number | null {
  const d = s.airFix?.epDates?.[String(ep)]
  return d ? parseAt(d) : null
}

function epDateKeys(s: Show): number[] {
  const m = s.airFix?.epDates
  return m ? Object.keys(m).map(Number).filter(episodeNumber) : []
}

/**
 * 已放送集数 = 满足 epTime <= now 的最大集号,封顶总集数。
 * 无任何可用规则(无 begin 且无校正,或长篇周数折算不可靠)返回 undefined。
 */
export function airedCount(s: Show, now: number): number | undefined {
  const total = totalEps(s)
  const f = s.airFix
  const keys = epDateKeys(s)

  const hasRule = !!((s.begin && !s.timePending) || f?.advanceEps || (f?.anchorEp != null && f.anchorAt) || keys.length)
  if (!hasRule) return undefined
  // 开播 400 天以上且不知总集数的长篇,周数折算不可靠(除非有校正兜底)
  if (s.begin && !total && now - s.begin > 400 * DAY_MS && !f) return undefined

  if (!Number.isFinite(now)) return undefined
  const covered = new Set(keys)
  let aired = 0
  // Each inferred segment is monotone. Compute its last aired episode directly;
  // only walk backwards over explicit exceptions, never over the whole series.
  const range = (first: number, last: number, at: number | null, pm: number) => {
    last = Math.min(last, total ?? Number.MAX_SAFE_INTEGER)
    if (!episodeNumber(first) || !episodeNumber(last) || last < first || at === null || !Number.isFinite(at) || now < at) return
    let candidate = pm === 0 ? last : pm > 0 && Number.isFinite(pm)
      ? Math.min(last, first + Math.floor((now - at) / pm)) : first
    if (!Number.isSafeInteger(candidate)) return
    while (candidate >= first && covered.has(candidate)) candidate--
    if (candidate >= first) aired = Math.max(aired, candidate)
  }
  const pm = periodMs(s)
  const advance = episodeNumber(f?.advanceEps) ? f.advanceEps : 0
  const anchor = episodeNumber(f?.anchorEp) && parseAt(f.anchorAt) !== null ? f.anchorEp : undefined
  const runs = recordedRuns(s)
  if (advance) range(1, advance, advanceAt(s), 0)
  if (s.begin && !s.timePending && Number.isFinite(pm) && pm >= 0) {
    const last = Math.min(anchor ? anchor - 1 : Number.MAX_SAFE_INTEGER, pm === 0 ? total ?? 1 : Number.MAX_SAFE_INTEGER)
    // 实播节奏接管的集留出空档,其余仍按线性推导
    let first = advance + 1
    for (const run of [...runs, undefined]) {
      range(first, Math.min(last, run ? run.first - 1 : Number.MAX_SAFE_INTEGER), finiteTime(alignPhase(s.begin + (first - 1) * pm, s)), pm)
      if (run) first = Math.max(first, run.last + 1)
    }
  }
  for (const run of runs) {
    const first = Math.max(run.first, advance + 1)
    range(first, Math.min(run.last, anchor ? anchor - 1 : Number.MAX_SAFE_INTEGER), run.at + (first - run.first) * pm, pm)
  }
  if (anchor) range(anchor, pm === 0 ? total ?? anchor : Number.MAX_SAFE_INTEGER, parseAt(f?.anchorAt), pm)
  for (const ep of keys) {
    const at = epDateOf(s, ep)
    if ((!total || ep <= total) && at !== null && at <= now) aired = Math.max(aired, ep)
  }

  return total ? Math.min(aired, total) : aired
}

/** 下一次放出(含整批);完结或无法推导返回 null */
export function nextEpisode(s: Show, now: number): Occurrence | null {
  const aired = airedCount(s, now)
  if (aired === undefined) return null
  const total = totalEps(s)
  const ep = aired + 1
  if (total && ep > total) return null
  const t = epTime(s, ep)
  if (t === null) return null
  // bangumi-data 标了完结且无人工校正 → 不再排未来集
  if (s.end && t > s.end && !s.airFix) return null
  let epEnd = ep
  while (epEnd - ep + 1 < MAX_RANGE_EPISODES && (!total || epEnd + 1 <= total) && epTime(s, epEnd + 1) === t) epEnd++
  return { ep, epEnd, t }
}

/** [lo, hi] 时间窗内的所有放出,按时刻排序;同刻连续集合并为单条 */
export function occurrencesBetween(s: Show, lo: number, hi: number): Occurrence[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) return []
  const total = totalEps(s)
  const f = s.airFix
  const pm = periodMs(s)
  const raw: { ep: number; t: number }[] = []
  const covered = new Set(epDateKeys(s)) // epDates 覆盖的集不再由其他规则生成

  // 精确时刻段(最高优先)
  if (f?.epDates) {
    for (const ep of covered) {
      if (total && ep > total) continue
      const t = epDateOf(s, ep)
      if (t !== null && t >= lo && t <= hi) raw.push({ ep, t })
    }
  }

  // 整批先行段
  if (episodeNumber(f?.advanceEps)) {
    const at = advanceAt(s)
    if (at !== null && at >= lo && at <= hi) {
      eachEpisode(1, Math.min(f.advanceEps, total ?? Infinity), ep => {
        if (!covered.has(ep)) raw.push({ ep, t: at })
      })
    }
  }

  // 实播节奏段
  const advance = episodeNumber(f?.advanceEps) ? f.advanceEps : 0
  const anchored = episodeNumber(f?.anchorEp) && parseAt(f.anchorAt) !== null ? f.anchorEp : Infinity
  const runs = recordedRuns(s)
  for (const run of runs) {
    const e0 = Math.max(run.first, advance + 1, run.first + Math.ceil((lo - run.at) / pm))
    const e1 = Math.min(run.last, anchored - 1, total ?? Infinity, run.first + Math.floor((hi - run.at) / pm))
    // 被下一条记录截住的集同刻放出
    const capped = run.cap >= lo && run.cap <= hi ? Math.max(run.first, advance + 1, run.first + Math.ceil((run.cap - run.at) / pm)) : Infinity
    eachEpisode(e0, Math.min(e1, capped - 1), ep => { const t = run.at + (ep - run.first) * pm; if (t < run.cap) raw.push({ ep, t }) })
    if (capped <= run.last) eachEpisode(capped, Math.min(run.last, anchored - 1, total ?? Infinity), ep => raw.push({ ep, t: run.cap }))
  }

  // 线性段(避开先行/锚点/实播节奏覆盖的集数区间)
  if (s.begin && !s.timePending && Number.isFinite(pm) && pm >= 0) {
    const begin = s.begin
    const linLo = advance + 1
    const linHi = anchored - 1
    // 前后各放宽一集:相位对齐(±半周期)可能把边缘集移入窗口,靠下面的窗口过滤收口
    const e0 = pm === 0 ? linLo : Math.max(linLo, Math.ceil((lo - s.begin) / pm + 1) - 1)
    const e1 = Math.min(linHi, pm === 0 ? total ?? 1 : Math.floor((hi - s.begin) / pm) + 2, total ?? Infinity)
    eachEpisode(e0, e1, ep => {
      if (covered.has(ep) || runs.some(r => ep >= r.first && ep <= r.last)) return
      const t = alignPhase(begin + (ep - 1) * pm, s)
      if (s.end && t > s.end && !f) return
      if (!Number.isFinite(t) || t < lo || t > hi) return // 相位平移可能移出窗口
      raw.push({ ep, t })
    })
  }

  // 锚点周更段
  if (episodeNumber(f?.anchorEp) && Number.isFinite(pm) && pm >= 0) {
    const at = parseAt(f.anchorAt)
    if (at !== null) {
      const e0 = pm === 0 ? f.anchorEp : Math.max(f.anchorEp, f.anchorEp + Math.ceil((lo - at) / pm))
      const e1 = pm === 0 ? total ?? f.anchorEp : Math.min(f.anchorEp + Math.floor((hi - at) / pm), total ?? Infinity)
      eachEpisode(e0, e1, ep => {
        const t = at + (ep - f.anchorEp!) * pm
        if (!covered.has(ep) && Number.isFinite(t) && t >= lo && t <= hi) raw.push({ ep, t })
      })
    }
  }

  // 同刻连续集合并为批(先行整批/一举多话)
  raw.sort((a, b) => a.t - b.t || a.ep - b.ep)
  const out: Occurrence[] = []
  for (const r of raw) {
    const last = out[out.length - 1]
    if (last && last.t === r.t && r.ep === last.epEnd + 1) last.epEnd = r.ep
    else out.push({ ep: r.ep, epEnd: r.ep, t: r.t })
  }
  return out
}

/** 已完结:最后一集已播(校正感知),或 bangumi-data 标了 end 且无人工校正 */
export function hasEnded(s: Show, now: number): boolean {
  const total = totalEps(s)
  if (total) {
    const t = epTime(s, total)
    if (t !== null) return t < now
  }
  return !!(s.end && s.end < now && !s.airFix)
}

/** 集数标签:"03" 或 "01-06" */
export function epLabel(o: Occurrence): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return o.epEnd > o.ep ? `${p(o.ep)}-${p(o.epEnd)}` : p(o.ep)
}
