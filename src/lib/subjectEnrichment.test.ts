import { describe, expect, it, vi } from 'vitest'
import { createSubjectEnricher, mergeSubjectMetadata } from './subjectEnrichment'
import type { Show } from '../types'
const show=(id:number):Show=>({id,nameCn:'Test',nameJp:'Test',periodDays:7,sites:[],fromCalendar:true})
const info=(id:number)=>({id, image:`https://lain.bgm.tv/${id}.jpg`,eps:12})
const settle=async()=>{for(let i=0;i<12;i++)await Promise.resolve()}
describe('persistent subject enrichment queue',()=>{
  it('processes subjects added by a network refresh after cached shows have loaded',async()=>{
    const apply=vi.fn(),fetch=vi.fn(async(id:number)=>info(id)),worker=createSubjectEnricher({read:()=>null,fetch,apply,wait:async()=>{}})
    worker.update([show(1)],{},0);await settle()
    worker.update([{...show(1),image:'cached'},show(2)],{},0);await settle()
    expect(fetch.mock.calls.map(c=>c[0])).toEqual([1,2]);expect(apply).toHaveBeenCalledWith(info(2));worker.dispose()
  })
  it('does not cancel or duplicate an active request when tracking or the list changes',async()=>{
    let finish!:(v:ReturnType<typeof info>)=>void
    const fetch=vi.fn(()=>new Promise<ReturnType<typeof info>>(r=>{finish=r})),apply=vi.fn()
    const worker=createSubjectEnricher({read:()=>null,fetch,apply,wait:async()=>{}})
    worker.update([show(1)],{},0);worker.update([show(1)],{1:'watching'},0)
    finish(info(1));await settle();expect(fetch).toHaveBeenCalledTimes(1);expect(apply).toHaveBeenCalledWith(info(1));worker.dispose()
  })
  it('ignores invalidated responses but queues that subject for the new generation',async()=>{
    const pending:((v:ReturnType<typeof info>)=>void)[]=[],apply=vi.fn(),fetch=vi.fn(()=>new Promise<ReturnType<typeof info>>(r=>pending.push(r)))
    const worker=createSubjectEnricher({read:()=>null,fetch,apply,wait:async()=>{}})
    worker.update([show(1)],{},0);worker.update([show(1)],{},1)
    pending[0](info(1));await settle();expect(apply).not.toHaveBeenCalled();expect(fetch).toHaveBeenCalledTimes(2)
    pending[1](info(1));await settle();expect(apply).toHaveBeenCalledTimes(1);worker.dispose()
  })
  it('uses cached metadata again when a fresh list drops its cover, without a network repeat',async()=>{
    const apply=vi.fn(),fetch=vi.fn(async(id:number)=>info(id)),worker=createSubjectEnricher({read:id=>info(id),fetch,apply})
    worker.update([show(1)],{},0);await settle();worker.update([show(1)],{},0);await settle()
    expect(fetch).not.toHaveBeenCalled();expect(apply).toHaveBeenCalledTimes(2);worker.dispose()
  })
  it('backs off failures and never updates the UI after disposal',async()=>{
    const fetch=vi.fn(async()=>{throw Error('offline')}),apply=vi.fn(),worker=createSubjectEnricher({read:()=>null,fetch,apply,wait:async()=>{}})
    worker.update([show(1)],{},0);await settle();worker.update([show(1)],{},0);await settle()
    expect(fetch).toHaveBeenCalledTimes(1);worker.dispose();worker.update([show(2)],{},0);expect(apply).not.toHaveBeenCalled()
  })
})

it('replaces unknown zero totals and blank covers without repeated no-op renders',()=>{
 const shows=[{...show(1),epsTotal:0,image:''}]
 const merged=mergeSubjectMetadata(shows,info(1))!
 expect(merged[0].epsTotal).toBe(12);expect(merged[0].image).toBe(info(1).image)
 expect(mergeSubjectMetadata(merged,info(1))).toBe(merged)
 expect(mergeSubjectMetadata(merged,info(2))).toBe(merged)
})
it('rejects mismatched subject responses without changing unrelated shows',async()=>{
 const apply=vi.fn(),worker=createSubjectEnricher({read:()=>info(2),fetch:vi.fn(),apply})
 worker.update([show(1)],{},0);await settle();expect(apply).not.toHaveBeenCalled();worker.dispose()
})
