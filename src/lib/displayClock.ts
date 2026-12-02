import { useEffect, type DependencyList, type EffectCallback } from 'react'
const BACKGROUND_TICK = 'btt-background-tick'
/** No React state updates while hidden; reminder/tray tasks still get local ticks. */
export function installDisplayClock(update: (now: number) => void) {
  const tick = () => {
    if (document.visibilityState === 'visible') update(Date.now())
    else window.dispatchEvent(new Event(BACKGROUND_TICK))
  }
  const resume = () => { if (document.visibilityState === 'visible') tick() }
  const timer = window.setInterval(tick, 30_000)
  document.addEventListener('visibilitychange', resume)
  return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange',resume) }
}
/** Reuse the current settings on background ticks, without rendering the timetable. */
export function useClockTask(task: EffectCallback, deps: DependencyList) {
  useEffect(() => {
    let dispose: ReturnType<EffectCallback>
    const run = () => { if (typeof dispose === 'function') dispose(); dispose = task() }
    run()
    window.addEventListener(BACKGROUND_TICK, run)
    return () => { window.removeEventListener(BACKGROUND_TICK,run); if (typeof dispose === 'function') dispose() }
  }, deps)
}
