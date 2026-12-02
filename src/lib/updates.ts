import { installUpdateChecks } from './updateChecks'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isDesktopNativeApp, isNativeApp, nativePlatform } from './native'
import { createBackup } from './backups'
import { loadPersisted } from './store'
import { t } from './i18n'
import { confirmAction } from './confirm'
import { recordDiagnostic } from './diagnostics'

export interface UpdateInfo { version: string; body: string; date?: string }
export const RELEASES_URL = 'https://github.com/MASUKA2018/Bangumi_ClassTimeTable/releases'
const android = () => nativePlatform() === 'android' && isNativeApp()
export const supportsAppUpdates = () => isDesktopNativeApp() || android()
const LAST_CHECK = 'btt:update-check:v1'
const NEXT_CHECK = 'btt:update-next:v1'
function saveNext(at: number) { try { localStorage.setItem(NEXT_CHECK,String(at)) } catch {} }
export function useAppUpdates(automatic: boolean) {
  const [status, setStatus] = useState<'idle' | 'checking' | 'available' | 'current' | 'error' | 'installing'>('idle')
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [stage, setStage] = useState('idle')
  const [checkedAt, setCheckedAt] = useState<number | null>(() => Number(localStorage.getItem(LAST_CHECK)) || null)
  const busy = useRef(false)
  const cancelRequested = useRef(false)
  const nativeInstalling = useRef(false)
  const check = useCallback(async () => {
    if (busy.current || !supportsAppUpdates()) return
    busy.current = true
    setStatus('checking'); setError('')
    // Persist attempts too, so offline restarts cannot hammer the version service.
    saveNext(Date.now() + 3600_000)
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      const result = await invoke<UpdateInfo | null>(android() ? 'android_check_update' : 'check_app_update')
      setUpdate(result); setStatus(result ? 'available' : 'current')
      const at = Date.now(); setCheckedAt(at); saveNext(at + 24 * 3600_000)
      try { localStorage.setItem(LAST_CHECK, String(at)) } catch {}
    } catch (e) {
      setStatus('error'); setError(String(e))
    } finally { busy.current = false; if (typeof window !== 'undefined') window.dispatchEvent(new Event('btt-update-check-finished')) }
  }, [])
  useEffect(() => {
    if (!automatic || !supportsAppUpdates()) return
    return installUpdateChecks(check, () => Number(localStorage.getItem(NEXT_CHECK)) ||
      (Number(localStorage.getItem(LAST_CHECK)) ? Number(localStorage.getItem(LAST_CHECK)) + 24 * 3600_000 : 0))
  }, [automatic,check])
  useEffect(() => {
    if (!isDesktopNativeApp() || android()) return
    let alive = true
    const disposers: (() => void)[] = []
    const retain = (dispose: () => void) => { if (alive) disposers.push(dispose); else dispose() }
    void (async () => {
      const { listen } = await import('@tauri-apps/api/event')
      retain(await listen<{ downloaded: number; total?: number }>('btt-update-progress', ({ payload }) => {
        setProgress(payload.total ? Math.min(100, Math.floor(100 * payload.downloaded / payload.total)) : null)
      }))
      retain(await listen<string>('btt-update-stage', ({ payload }) => {
        if (['checking','downloading','verifying','installing','restarting'].includes(payload)) { setStage(payload); recordDiagnostic('update', payload, 'started') }
      }))
    })().catch(e => { recordDiagnostic('update', 'listener', 'error'); console.warn('Update listener unavailable', e) })
    return () => { alive = false; disposers.forEach(dispose => dispose()) }
  }, [])
  useEffect(() => {
    if (!android() || status !== 'installing') return
    let alive = true, polling = false
    const poll = async () => {
      if (polling || !nativeInstalling.current) return
      polling = true
      try {
        const { invoke } = await import('@tauri-apps/api/core')
        const data = await invoke<{ stage: string; downloaded: number; total: number }>('android_update_status')
        if (alive && !cancelRequested.current && ['checking','downloading','verifying','installing'].includes(data.stage)) {
          setStage(data.stage)
          setProgress(data.total ? Math.min(100,Math.floor(data.downloaded * 100 / data.total)) : null)
        }
      } catch {} finally { polling = false }
    }
    const timer = setInterval(() => void poll(),500)
    return () => { alive = false; clearInterval(timer) }
  }, [status])
  const cancel = useCallback(async () => {
    if (!android() || !busy.current) return
    cancelRequested.current = true; setStage('cancelling')
    try { const { invoke } = await import('@tauri-apps/api/core'); await invoke('android_cancel_update') }
    catch (e) { cancelRequested.current = false; setError(String(e)) }
  }, [])
  const install = useCallback(async () => {
    if (!update || busy.current) return
    busy.current = true; cancelRequested.current = false; setError('')
    try {
      if (!await confirmAction(t(android() ? '更新前会先备份追番数据，然后下载 APK 并打开系统安装界面。首次安装需要允许本应用安装更新，最后请在系统界面确认安装。继续？' : '安装更新会先备份追番数据，然后关闭并重启程序。继续？'))) {
        setStage('cancelled'); recordDiagnostic('update', 'confirm', 'cancelled'); return
      }
      setStatus('installing'); setStage('backup'); setProgress(null); recordDiagnostic('update', 'backup', 'started')
      await createBackup(loadPersisted(), 'restore')
      if (cancelRequested.current) { setStatus('available'); setStage('cancelled'); return }
      setStage('checking')
      const { invoke } = await import('@tauri-apps/api/core')
      if (android()) {
        setStage('checking'); nativeInstalling.current = true
        const result = await invoke<string>('android_install_update', { expectedVersion: update.version })
        setStage(result === 'permission-required' ? 'permission' : 'installer-opened')
        setStatus('available')
      } else await invoke('install_app_update', { expectedVersion: update.version })
    } catch (e) {
      if (cancelRequested.current) { setStatus('available'); setStage('cancelled'); setProgress(null) }
      else { setStatus('error'); setError(String(e)); recordDiagnostic('update', 'install', 'error', undefined, e) }
    }
    finally { nativeInstalling.current = false; busy.current = false }
  }, [update])
  return { status, update, error, progress, stage, checkedAt, check, install, cancel }
}
export type AppUpdates = ReturnType<typeof useAppUpdates>
