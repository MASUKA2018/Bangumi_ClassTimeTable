import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installDisplayClock } from './displayClock'
import { bufferedDataCache,cachedData } from './dataCache'
import { installUpdateChecks } from './updateChecks'
import { mockStorage } from './testStorage'
let win:EventTarget,doc:EventTarget & {visibilityState:string}
beforeEach(()=>{
 vi.useFakeTimers();mockStorage();win=new EventTarget();doc=Object.assign(new EventTarget(),{visibilityState:'visible'})
 vi.stubGlobal('window',Object.assign(win,{setInterval,clearInterval}));vi.stubGlobal('document',doc)
})
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()})
it('stops hidden renders, continues reminder ticks and immediately catches up on resume',()=>{
 const render=vi.fn(),reminders=vi.fn(),dispose=installDisplayClock(render)
 win.addEventListener('btt-background-tick',reminders)
 vi.advanceTimersByTime(30000);expect(render).toHaveBeenCalledTimes(1)
 doc.visibilityState='hidden';vi.advanceTimersByTime(90000)
 expect(render).toHaveBeenCalledTimes(1);expect(reminders).toHaveBeenCalledTimes(3)
 doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));expect(render).toHaveBeenCalledTimes(2)
 dispose();vi.advanceTimersByTime(30000);expect(render).toHaveBeenCalledTimes(2)
})
it('merges public-cache updates and flushes only the latest value',()=>{
 const writer=bufferedDataCache('test'),spy=vi.spyOn(localStorage,'setItem')
 writer.put([1]);writer.put([1,2]);writer.put([1,2,3]);expect(spy).not.toHaveBeenCalled()
 vi.advanceTimersByTime(1500);expect(spy).toHaveBeenCalledTimes(1);expect(cachedData('test')?.value).toEqual([1,2,3])
 writer.put([4]);writer.flush();expect(cachedData('test')?.value).toEqual([4]);vi.advanceTimersByTime(2000);expect(spy).toHaveBeenCalledTimes(2)
})
it('checks again while continuously running, backs off failures and suspends checks when hidden',async()=>{
 let next=0
 const check=vi.fn(async()=>{next=Date.now()+(check.mock.calls.length===1?3600000:86400000)})
 const dispose=installUpdateChecks(check,()=>next)
 await vi.advanceTimersByTimeAsync(10000);expect(check).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(3599999);expect(check).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(1);expect(check).toHaveBeenCalledTimes(2)
 doc.visibilityState='hidden';await vi.advanceTimersByTimeAsync(86400000);expect(check).toHaveBeenCalledTimes(2)
 doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));await vi.advanceTimersByTimeAsync(0);expect(check).toHaveBeenCalledTimes(3)
 dispose();await vi.advanceTimersByTimeAsync(86400000);expect(check).toHaveBeenCalledTimes(3)
})

it('runs hidden reminder tasks with current settings without rendering the view',async()=>{
 const React=await import('react'),{create,act}=await import('react-test-renderer'),{useClockTask}=await import('./displayClock')
 let renders=0
 const task=vi.fn()
 function Harness({label}:{label:string}) {
   renders++
   const [now,setNow]=React.useState(Date.now())
   React.useEffect(()=>installDisplayClock(setNow),[])
   useClockTask(()=>{task(label,Date.now())},[now,label])
   return null
 }
 let renderer!:ReturnType<typeof create>
 await act(async()=>{renderer=create(React.createElement(Harness,{label:'old'}))})
 expect(renders).toBe(1);expect(task).toHaveBeenCalledTimes(1)
 doc.visibilityState='hidden'
 await act(async()=>{await vi.advanceTimersByTimeAsync(90000)})
 expect(renders).toBe(1);expect(task).toHaveBeenCalledTimes(4)
 await act(async()=>{renderer.update(React.createElement(Harness,{label:'new'}))})
 await act(async()=>{await vi.advanceTimersByTimeAsync(30000)})
 expect(renders).toBe(2);expect(task.mock.lastCall?.[0]).toBe('new')
 await act(async()=>{renderer.unmount()})
 const count=task.mock.calls.length
 await vi.advanceTimersByTimeAsync(90000);expect(task).toHaveBeenCalledTimes(count)
})
