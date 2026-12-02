/** Wake at the next allowed check, and re-evaluate after focus/network/manual checks. */
export function installUpdateChecks(check: () => Promise<void>, nextAt: () => number) {
  let timer: ReturnType<typeof setTimeout>, active = true, running = false
  const arm = () => {
    clearTimeout(timer)
    if (active) timer = setTimeout(run, Math.min(24 * 3600_000, Math.max(10_000, nextAt() - Date.now())))
  }
  const run = async () => {
    if (!active || running) return
    if (document.visibilityState !== 'visible') { clearTimeout(timer); return }
    if (Date.now() < nextAt()) { arm(); return }
    running = true
    try { await check() } finally { running = false; arm() }
  }
  const resume = () => { if (document.visibilityState === 'visible') { if (Date.now() >= nextAt()) void run(); else arm() } }
  window.addEventListener('online',resume); window.addEventListener('focus',resume)
  window.addEventListener('btt-update-check-finished',arm); document.addEventListener('visibilitychange',resume)
  arm()
  return () => {
    active = false; clearTimeout(timer)
    window.removeEventListener('online',resume); window.removeEventListener('focus',resume)
    window.removeEventListener('btt-update-check-finished',arm); document.removeEventListener('visibilitychange',resume)
  }
}
