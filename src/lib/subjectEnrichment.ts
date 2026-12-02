import { useEffect, useRef } from 'react'
import type { Show, WatchStatus } from '../types'
import { fetchSubject, readCachedSubject, type SubjectInfo } from './api'

/** Preserve references for no-op metadata responses, including unknown (zero) episode totals. */
export function mergeSubjectMetadata(shows: Show[] | null, info: SubjectInfo): Show[] | null {
  if (!shows) return shows
  let changed = false
  const next = shows.map(show => {
    if (show.id !== info.id) return show
    const merged = { ...show, epsTotal: show.epsTotal || info.eps, image: show.image || info.image,
      score: show.score ?? info.score, rank: show.rank ?? info.rank, ratingTotal: show.ratingTotal ?? info.ratingTotal }
    if (merged.epsTotal === show.epsTotal && merged.image === show.image && merged.score === show.score && merged.rank === show.rank && merged.ratingTotal === show.ratingTotal) return show
    changed = true; return merged
  })
  return changed ? next : shows
}

/** One worker survives show-list refreshes; stale generations never change the UI. */
export function createSubjectEnricher(deps: {
  read: typeof readCachedSubject; fetch: typeof fetchSubject; apply: (info: SubjectInfo) => void
  wait?: () => Promise<void>
}) {
  let stopped = false, running = false, generation = 0, revision = -1
  let wanted = new Map<number, Show>()
  const queue = new Map<number, Show>(), complete = new Map<number, SubjectInfo>(), failed = new Map<number, number>()
  let inFlight: number | null = null, inFlightGeneration = -1
  async function drain() {
    if (running || stopped) return
    running = true
    try {
      while (!stopped && queue.size) {
        const [id] = queue.keys(); queue.delete(id)
        if (!wanted.has(id)) continue
        const epoch = generation; inFlight = id; inFlightGeneration = epoch
        let network = false
        try {
          const cached = revision > 0 ? null : deps.read(id)
          network = !cached
          const info = cached ?? await deps.fetch(id, revision > 0)
          if (info.id !== id) throw new Error('Subject response ID mismatch')
          if (!stopped && epoch === generation) {
            complete.set(id, info)
            if (wanted.has(id)) deps.apply(info)
          }
        } catch { if (epoch === generation) failed.set(id, Date.now()) }
        finally { inFlight = null }
        if (network && !stopped) await (deps.wait?.() ?? new Promise<void>(resolve => setTimeout(resolve, 350)))
      }
    } finally { running = false }
  }
  return {
    update(shows: Show[], status: Record<number, WatchStatus>, nextRevision: number) {
      if (stopped) return
      if (revision !== nextRevision) { revision = nextRevision; generation++; complete.clear(); failed.clear(); queue.clear() }
      const tracked = (s: Show) => ['watching','wish'].includes(status[s.id])
      const targets = shows.filter(s => !s.image || (tracked(s) && !s.epsTotal))
        .sort((a,b) => Number(tracked(b)) - Number(tracked(a)) || Number(a.fromCalendar) - Number(b.fromCalendar))
      wanted = new Map(targets.map(s => [s.id,s])); queue.clear()
      for (const show of targets) {
        const info = complete.get(show.id)
        if (info) {
          if ((!show.image && info.image) || (tracked(show) && !show.epsTotal && info.eps)) deps.apply(info)
        } else if ((show.id !== inFlight || inFlightGeneration !== generation) && Date.now() - (failed.get(show.id) ?? -Infinity) >= 60_000) queue.set(show.id,show)
      }
      void drain()
    },
    retry() { failed.clear() },
    dispose() { stopped = true; generation++; queue.clear() },
  }
}

export function useSubjectEnrichment(shows: Show[] | null, status: Record<number, WatchStatus>, revision: number, apply: (info: SubjectInfo) => void) {
  const applyRef = useRef(apply); applyRef.current = apply
  const latest = useRef({shows,status,revision}); latest.current = {shows,status,revision}
  const worker = useRef<ReturnType<typeof createSubjectEnricher>>()
  useEffect(() => {
    worker.current = createSubjectEnricher({ read: readCachedSubject, fetch: fetchSubject, apply: info => applyRef.current(info) })
    const online = () => {
      worker.current?.retry()
      const current = latest.current; worker.current?.update(current.shows ?? [], current.status, current.revision)
    }
    window.addEventListener('online',online)
    return () => { window.removeEventListener('online',online); worker.current?.dispose(); worker.current = undefined }
  }, [])
  useEffect(() => { worker.current?.update(shows ?? [], status, revision) }, [shows,status,revision])
}
