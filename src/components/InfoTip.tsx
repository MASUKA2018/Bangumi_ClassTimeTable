import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../lib/i18n'

/** 弹窗与屏幕边缘、与叹号之间的距离 */
const EDGE = 12, GAP = 8

let closeOpen: (() => void) | null = null
/** 安卓返回键先问这里：有打开的说明就只关它，返回 true。 */
export function closeInfoTip(): boolean {
  const close = closeOpen
  close?.()
  return !!close
}

/**
 * 功能名后面的小圆圈叹号：说明平时收起，点开才在旁边弹出。
 * 只放“这个功能是什么”。出错、权限和进度等状态要让人马上看到，不放进来。
 * 不要放在 label 或 summary 里面，否则点弹窗会连带切换外面的开关。
 */
export default function InfoTip({ name, children }: { name: string; children: ReactNode }) {
  const button = useRef<HTMLButtonElement>(null), dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => {
    dialog.current?.close() // 由浏览器把焦点还给叹号
    setOpen(false) // 不等 close 事件：它到下一帧才来，页面在后台时更久
  }

  useLayoutEffect(() => {
    const box = dialog.current, from = button.current
    if (!open || !box || !from) return
    if (!box.open) box.showModal()
    const place = () => {
      const at = from.getBoundingClientRect(), right = window.innerWidth - EDGE, bottom = window.innerHeight - EDGE
      const below = at.bottom + GAP, above = at.top - GAP - box.offsetHeight
      const top = below + box.offsetHeight <= bottom || above < EDGE ? below : above
      box.style.left = `${Math.max(EDGE, Math.min(at.left - EDGE, right - box.offsetWidth))}px`
      box.style.top = `${Math.max(EDGE, Math.min(top, bottom - box.offsetHeight))}px`
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  useEffect(() => {
    if (!open) return
    closeOpen = close
    return () => { closeOpen = null }
  }, [open])

  return (
    <>
      <button ref={button} type="button" className="info-tip" aria-haspopup="dialog" aria-expanded={open}
        aria-label={t('{name}的说明', { name })} onClick={() => setOpen(true)}>
        <span aria-hidden>!</span>
      </button>
      {open && (
        <dialog ref={dialog} className="info-pop" aria-label={name} onClose={() => setOpen(false)}
          onClick={(e) => e.target === e.currentTarget && close()} onKeyDown={(e) => e.stopPropagation()}>
          <div className="info-pop-body">
            <div className="info-pop-head">
              <b>{name}</b>
              <button type="button" onClick={close} aria-label={t('关闭')}>×</button>
            </div>
            {children}
          </div>
        </dialog>
      )}
    </>
  )
}
