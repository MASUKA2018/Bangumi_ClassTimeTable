import { useEffect, useRef, useState } from 'react'
import type { AppUpdates } from '../lib/updates'
import { t } from '../lib/i18n'
const SNOOZE = 'btt:update-notice:v1'
const DAY = 24 * 3600_000
export function noticeDue(version: string, now = Date.now()): boolean {
  try { const saved=JSON.parse(localStorage.getItem(SNOOZE) ?? 'null'); return saved?.version !== version || !Number.isFinite(saved.until) || saved.until <= now } catch { return true }
}
export default function UpdateNotice({updates,enabled,blocked,onReview,onOpenChange}:{
  updates:AppUpdates;enabled:boolean;blocked:boolean;onReview:()=>void;onOpenChange:(open:boolean)=>void
}) {
  const dialog=useRef<HTMLDialogElement>(null), deferred=useRef(new Map<string,number>())
  const [open,setOpen]=useState(false)
  const version=updates.update?.version
  useEffect(()=>{
    if(!enabled || !version || updates.status!=='available'){setOpen(false);return}
    const show=()=>{
      if(enabled && !blocked && document.visibilityState==='visible' && updates.status==='available' && version && Date.now() >= (deferred.current.get(version) ?? 0) && noticeDue(version)) {
        setOpen(true)
      }
    }
    show(); document.addEventListener('visibilitychange',show)
    const timer=setInterval(show,60000) // Local snooze clock, no network requests.
    return()=>{document.removeEventListener('visibilitychange',show);clearInterval(timer)}
  },[enabled,blocked,updates.status,version])
  useEffect(()=>{
    onOpenChange(open)
    if(open)dialog.current?.showModal()
    else dialog.current?.close()
    return()=>{onOpenChange(false)}
  },[open,onOpenChange])
  const dismiss=()=>{
    if(version){
      deferred.current.set(version,Date.now()+DAY)
      try{localStorage.setItem(SNOOZE,JSON.stringify({version,until:Date.now()+DAY}))}catch{}
    }
    setOpen(false)
  }
  useEffect(()=>{
    if(!open)return
    const back=(event:Event)=>{event.preventDefault();event.stopImmediatePropagation();dismiss()}
    window.addEventListener('btt-back',back,true)
    return()=>window.removeEventListener('btt-back',back,true)
  },[open,version])
  if(!open || !updates.update)return null
  return <dialog ref={dialog} className="modal update-notice" aria-labelledby="update-notice-title" onCancel={e=>{e.preventDefault();dismiss()}} onKeyDown={e=>e.stopPropagation()}>
    <h2 id="update-notice-title">{t('发现新版本')} {version}</h2>
    <p>{t('新版已可下载，安装前会备份追番数据。')}</p>
    {updates.update.body && <p className="release-notes">{updates.update.body}</p>}
    <div className="update-notice-actions">
      <button className="iconbtn" onClick={dismiss}>{t('稍后提醒')}</button>
      <button className="iconbtn accent" onClick={()=>{dismiss();onReview()}}>{t('前往更新')}</button>
    </div>
  </dialog>
}
