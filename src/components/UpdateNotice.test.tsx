import { create,act,type ReactTestRenderer } from 'react-test-renderer'
import { beforeEach,afterEach,expect,it,vi } from 'vitest'
import UpdateNotice,{noticeDue} from './UpdateNotice'
import {mockStorage} from '../lib/testStorage'
import type {AppUpdates} from '../lib/updates'
let doc:EventTarget & {visibilityState:string},renderer:ReactTestRenderer|undefined
const updates={status:'available',update:{version:'0.6.9',body:'更新说明'},install:vi.fn()} as unknown as AppUpdates
const review=vi.fn(),change=vi.fn()
const render=(blocked=false,enabled=true,u=updates)=><UpdateNotice updates={u} enabled={enabled} blocked={blocked} onReview={review} onOpenChange={change}/>
beforeEach(()=>{vi.useFakeTimers();mockStorage();doc=Object.assign(new EventTarget(),{visibilityState:'visible'});vi.stubGlobal('document',doc);vi.stubGlobal('window',new EventTarget());review.mockClear();change.mockClear()})
afterEach(async()=>{await act(async()=>renderer?.unmount());renderer=undefined;vi.useRealTimers();vi.unstubAllGlobals()})
it('automatically shows a new version and routes to updates without installing',async()=>{
 await act(async()=>{renderer=create(render())});expect(renderer!.root.findAllByType('dialog')).toHaveLength(1)
 await act(async()=>renderer!.root.findAllByType('button')[1].props.onClick())
 expect(review).toHaveBeenCalledTimes(1);expect(updates.install).not.toHaveBeenCalled();expect(renderer!.toJSON()).toBeNull()
})
it('defers until foreground and until other dialogs are closed',async()=>{
 doc.visibilityState='hidden';await act(async()=>{renderer=create(render())});expect(renderer!.toJSON()).toBeNull()
 doc.visibilityState='visible';await act(async()=>{doc.dispatchEvent(new Event('visibilitychange'))});expect(renderer!.root.findAllByType('dialog')).toHaveLength(1)
 await act(async()=>renderer!.unmount());renderer=undefined
 await act(async()=>{renderer=create(render(true))});expect(renderer!.toJSON()).toBeNull()
 await act(async()=>renderer!.update(render(false)));expect(renderer!.root.findAllByType('dialog')).toHaveLength(1)
})
it('snoozes the same version for 24 hours, while a newer version can prompt immediately',async()=>{
 await act(async()=>{renderer=create(render())})
 await act(async()=>renderer!.root.findAllByType('button')[0].props.onClick())
 expect(noticeDue('0.6.9')).toBe(false)
 await act(async()=>renderer!.update(render(false,true,{...updates,update:{version:'0.6.10',body:''}})))
 expect(renderer!.root.findAllByType('dialog')).toHaveLength(1)
 await act(async()=>{await vi.advanceTimersByTimeAsync(86400000)})
 expect(noticeDue('0.6.9')).toBe(true)
})
it('respects disabled automatic reminders and clears stale modal state when no update remains',async()=>{
 await act(async()=>{renderer=create(render(false,false))});expect(renderer!.toJSON()).toBeNull()
 await act(async()=>renderer!.update(render()));expect(renderer!.root.findAllByType('dialog')).toHaveLength(1)
 await act(async()=>renderer!.update(render(false,true,{...updates,status:'current',update:null})))
 expect(renderer!.toJSON()).toBeNull();expect(change.mock.lastCall?.[0]).toBe(false)
})
