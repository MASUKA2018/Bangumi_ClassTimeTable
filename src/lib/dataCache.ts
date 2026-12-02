import { useEffect, useMemo } from 'react'
import type { Show } from '../types'
/** Public data only; never accounts, progress or sync queues. */
export function cachedData<T>(key: string): { at: number; value: T } | null {
  try {
    const item = JSON.parse(localStorage.getItem(`btt:data:${key}:v1`) ?? 'null')
    return item && Number.isFinite(item.at) && item.value ? item : null
  } catch { return null }
}
export function cacheData<T>(key: string, value: T): void {
  try { localStorage.setItem(`btt:data:${key}:v1`, JSON.stringify({ at: Date.now(), value })) } catch {}
}

/** Render public cached shows immediately while network refresh runs in the background. */
export function cachedShows(): Show[] | null {
  const value = cachedData<unknown>('live-shows')?.value
  if (!Array.isArray(value) || !value.length || value.length > 3000) return null
  return value.every(s => s && Number.isSafeInteger(s.id) && s.id > 0 && typeof s.nameJp === 'string'
    && Number.isFinite(s.periodDays) && s.periodDays >= 0 && Array.isArray(s.sites)) ? value : null
}

/** Buffer public metadata; progress/account writes deliberately do not use this. */
export function bufferedDataCache<T>(key: string, delay = 1500) {
  let value: T | null = null, timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    clearTimeout(timer); timer = undefined
    if (value !== null) { cacheData(key,value); value = null }
  }
  return {
    put(next: T) { value = next; if (timer === undefined) timer = setTimeout(flush,delay) },
    flush,
  }
}
export function useBufferedDataCache<T>(key: string, value: T | null) {
  const writer = useMemo(() => bufferedDataCache<T>(key), [key])
  useEffect(() => { if (value !== null) writer.put(value) }, [writer,value])
  useEffect(() => {
    const hidden = () => { if (document.visibilityState !== 'visible') writer.flush() }
    window.addEventListener('pagehide',writer.flush); document.addEventListener('visibilitychange',hidden)
    return () => { writer.flush(); window.removeEventListener('pagehide',writer.flush); document.removeEventListener('visibilitychange',hidden) }
  }, [writer])
}
