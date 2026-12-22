import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setLang } from '../lib/i18n'
import InfoTip, { closeInfoTip } from './InfoTip'

let renderer: ReactTestRenderer | undefined, win: EventTarget
const box = { open: false, offsetWidth: 300, offsetHeight: 100, style: {} as Record<string, string>, showModal: vi.fn(() => { box.open = true }), close: vi.fn(() => { box.open = false }) }
let at = { left: 80, top: 540, bottom: 556 }
const show = async () => {
  await act(async () => {
    renderer = create(<InfoTip name="开机启动"><p>说明文字</p></InfoTip>, {
      createNodeMock: (element) => element.type === 'dialog' ? box : { getBoundingClientRect: () => at },
    })
  })
}
const tip = () => renderer!.root.findByProps({ className: 'info-tip' })
const open = async () => act(async () => tip().props.onClick())
const popups = () => renderer!.root.findAllByType('dialog')

beforeEach(() => {
  win = Object.assign(new EventTarget(), { innerWidth: 400, innerHeight: 869 })
  vi.stubGlobal('window', win); setLang('zh-Hans')
  at = { left: 80, top: 540, bottom: 556 }; box.open = false; box.style = {}; box.close.mockClear()
})
afterEach(async () => { await act(async () => renderer?.unmount()); renderer = undefined; vi.unstubAllGlobals() })

it('keeps the explanation hidden until the button is pressed', async () => {
  await show()
  expect(JSON.stringify(renderer!.toJSON())).not.toContain('说明文字')
  expect(tip().props['aria-label']).toBe('开机启动的说明')
  await open()
  expect(box.open).toBe(true)
  expect(JSON.stringify(renderer!.toJSON())).toContain('说明文字')
})
it('closes at once when the area beside it is tapped, but not when its text is', async () => {
  await show(); await open()
  const inside = {}
  await act(async () => popups()[0].props.onClick({ target: inside, currentTarget: box }))
  expect(popups()).toHaveLength(1)
  await act(async () => popups()[0].props.onClick({ target: box, currentTarget: box }))
  expect(popups()).toHaveLength(0)
  expect(box.close).toHaveBeenCalledTimes(1)
})
it('takes the back button for itself only while it is open', async () => {
  const back = async () => { let used = false; await act(async () => { used = closeInfoTip() }); return used }
  await show()
  expect(await back()).toBe(false)
  await open()
  expect(await back()).toBe(true)
  expect(popups()).toHaveLength(0)
  expect(await back()).toBe(false)
})
it('stays on the screen and does not cover the button', async () => {
  await show(); await open()
  expect(box.style).toEqual({ left: '68px', top: '564px' })
  at = { left: 380, top: 840, bottom: 856 } // 右下角：移到上方并靠右收住
  await act(async () => { win.dispatchEvent(new Event('resize')) })
  expect(box.style).toEqual({ left: '88px', top: '732px' })
})
