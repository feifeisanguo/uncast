import {expect,test} from 'bun:test';
import {canonical,compare} from '../engine/core/canonical.ts';
import {advance,advanceBy,createWorld,project,projectEvents,restore,save,type Session} from '../engine/core/kernel.ts';
import type {LifeState} from '../engine/rules/life.ts';
import type {Script} from '../protocol/model.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

const rules=await loadRuleset('.','standard',digest);
const script:Script=await Bun.file('scenarios/season.json').json();
const start=createWorld(script,rules,digest);
const offers=(s:Session,id='commander')=>(project(s,id).domains.life as {offers:{offerId:string}[]}).offers;
const life=(s:Session)=>s.state.domains.life as LifeState;

const court:Script=await Bun.file('scenarios/court.json').json();
const resume=(s:Session)=>restore(JSON.parse(canonical(save(s,digest))),rules,digest);
const rowsFor=(s:Session,id:string)=>projectEvents(s,id) as {seq:number;kind:string;data:Record<string,unknown>}[];

test('VIEW-001 / INF-010: original court without domains publishes authorized history across two months',()=>{
  expect(court).not.toHaveProperty('domains');
  const end=advanceBy(createWorld(court,rules,digest),78,digest);
  expect(end.state.domains).toEqual({});
  const proof={publicFactId:'court.1',liableFactionId:'south',actionType:'ambush',assessed:25};
  const loaded=resume(end);
  expect(loaded.history).toEqual(end.history);
  expect(loaded.state.visibility.public.length).toBeGreaterThan(0);
  for(const id of ['commander','observer']){
    const rows=rowsFor(loaded,id),events=(kind:string)=>rows.filter(e=>e.kind===kind);
    expect(rows).toEqual(rowsFor(end,id));
    expect(rows.length).toBe(loaded.state.visibility.inboxes.find(x=>x.seatId===id)!.length);
    expect(rows.map(e=>e.seq)).toEqual(rows.map((_,i)=>i+1));
    expect(events('lossObserved')).toMatchObject([{phase:'W6',weekIndex:0,data:{loss:30}}]);
    expect(events('casePublished')).toMatchObject([{phase:'C6',weekIndex:3,data:proof}]);
    expect(events('credibilityBasis')).toMatchObject([{phase:'C6',weekIndex:7,data:proof}]);
    expect(events('credibilityClosed')).toMatchObject([{phase:'C6',weekIndex:7,data:{factionId:'south',deduction:25,next:65,tier:'可盟'}}]);
    expect(events('evidenceFrozen').map(e=>e.data)).toEqual(id==='commander'?[{establishedWeekIndex:1}]:[]);
    expect(events('accepted').map(e=>e.data.id)).toEqual(id==='commander'?['invest']:[]);
    expect(new Set(events('produced').map(e=>e.data.cityId))).toEqual(new Set(id==='commander'?['A','B','C','D']:['E']));
    expect(canonical(rows)).not.toMatch(/incidentId|responsibilityId|actorId|releasePhase|"raid"/);
  }
  expect(()=>projectEvents(loaded,'unknown')).toThrow('NOT_AUTHORIZED');
});

test('SAVE-001 / CLOCK-001: court replay mid-window publishes only at W6 and C6 and resumes each seat cursor',()=>{
  const initial=createWorld(court,rules,digest),end=advanceBy(initial,78,digest);
  let current=initial;
  for(const [from,seal,phase] of [[0,12,'W6'],[12,19,'W6'],[33,39,'C6'],[72,78,'C6']] as const){
    const prior=advanceBy(current,from-current.steps,digest);
    const pending=advanceBy(prior,seal-from-1,digest);
    expect(pending.history).toBe(prior.history);
    const restored=resume(pending);
    expect(restored.history).toEqual(prior.history);
    current=advance(restored,digest);
    for(const {id} of initial.state.seats){
      const prefix=projectEvents(prior,id);
      expect(projectEvents(restored,id)).toEqual(prefix);
      const delta=projectEvents(current,id,prefix.length);
      expect(delta.length).toBeGreaterThan(0);
      expect(delta).toMatchObject(delta.map((_,i)=>({seatId:id,phase,seq:prefix.length+i+1})));
      expect([...prefix,...delta]).toEqual(projectEvents(current,id));
    }
  }
  expect(current.commits).toEqual(end.commits);
  expect(current.history).toEqual(end.history);
});

test('VIEW-001: original relief without offices gives only the issuer its private receipt',async()=>{
  const relief:Script=await Bun.file('scenarios/relief.json').json();
  expect(relief).not.toHaveProperty('domains');
  const first=resume(advanceBy(createWorld(relief,rules,digest),12,digest));
  expect(projectEvents(first,'commander')).toMatchObject([{seq:1,phase:'W6',kind:'accepted',data:{id:'rescue',remaining:2}}]);
  expect(projectEvents(first,'observer')).toEqual([]);
});

test('VIEW-001 / SAVE-001: archive reconstructs all authorized pages without storing a second copy',()=>{
  const first=advanceBy(start,12,digest),next=advanceBy(first,105,digest);
  const log=projectEvents(first,'commander');
  expect(log.length).toBeGreaterThan(0);
  const page=first.history.inboxes.find(x=>x.seatId==='commander')!.pages[0]!;
  expect(next.history.inboxes.find(x=>x.seatId==='commander')!.pages[0]).toBe(page);
  expect(Object.isFrozen(page.entries)).toBeTrue();
  const raw=save(next,digest);
  const head=raw.state.visibility;
  expect(Object.keys(head.public)).toEqual(['length']);
  expect(Object.keys(head.inboxes[0]!).sort()).toEqual(['characterId','cities','factionId','length','seatId','units']);
  const pages=next.history.inboxes[0]!.pages;
  expect(()=>restore({...raw,state:{...raw.state,visibility:{...head,public:{...head.public,pages}}}},rules,digest)).toThrow('ARCHIVE_MISMATCH');
  expect(raw).not.toHaveProperty('history');expect(raw).not.toHaveProperty('pathArchive');
  expect(canonical(raw.state.visibility)).not.toContain('"pages"');
  expect(raw.commits.at(-1)!.stateHash).toBe(digest(canonical(raw.state)));
  const loaded=restore(JSON.parse(canonical(raw)),rules,digest);
  expect(loaded.history).toEqual(next.history);
  for(const {id} of next.state.seats){
    const rows=projectEvents(next,id);
    expect(rows.length).toBe(next.state.visibility.inboxes.find(x=>x.seatId===id)!.length);
    for(const offset of [0,1,Math.floor(rows.length/2),rows.length,rows.length+1])
      expect(projectEvents(loaded,id,offset)).toEqual(rows.slice(offset));
  }
  expect(projectEvents(first,'commander')).toEqual(log);
  expect(()=>restore({...raw,history:next.history},rules,digest)).toThrow('ARCHIVE_MISMATCH');
  const forged=structuredClone(raw);forged.state.visibility.inboxes[0]!.length++;
  expect(()=>restore(forged,rules,digest)).toThrow('ARCHIVE_MISMATCH');
});

test('LIFE-003: closed groups leave the live world only upon next W6; private history survives replay',()=>{
  const season=advanceBy(start,117,digest),before=advanceBy(season,11,digest);
  expect(before.history).toBe(season.history);expect(before.pathArchive).toEqual({});
  expect(life(before).lives.some(l=>l.offers.length>0)).toBeTrue();
  const after=advance(before,digest);
  expect(life(after).lives.every(l=>!l.offers.length)).toBeTrue();
  expect(offers(after)).toEqual(offers(season));expect(offers(after)).toHaveLength(1);
  expect(Object.isFrozen(after.pathArchive)).toBeTrue();
  const end=advanceBy(after,105,digest);
  expect(offers(end).map(o=>o.offerId)).toEqual(['path.0.actor.commander','path.1.actor.commander']);
  expect(offers(end,'observer').every(o=>o.offerId.endsWith('.actor.observer'))).toBeTrue();
  expect(life(end).lives.every(l=>l.offers.length<=1)).toBeTrue();
  const loaded=restore(JSON.parse(canonical(save(end,digest))),rules,digest);
  expect(loaded.pathArchive).toEqual(end.pathArchive);
  expect(offers(loaded)).toEqual(offers(end));
  expect(advanceBy(restore(save(before,digest),rules,digest),106,digest).commits).toEqual(end.commits);
});

test('LIFE-002: the selected catalog, not a legacy list, authorizes a personal path event',async()=>{
  const reform=await loadRuleset('.','reform',digest);
  const battle={kind:'attack' as const,intentId:'battle',seatId:'commander',attackerUnitId:'garrison',targetUnitId:'raiders',sequence:0,weekIndex:0};
  const choice={kind:'choose' as const,intentId:'pick',seatId:'commander',cardId:'z',sequence:1,weekIndex:11};
  const s=advanceBy(createWorld({...script,domains:['life'],intents:[battle,choice]},reform,digest),129,digest);
  const paths=(seat:string)=>(projectEvents(s,seat) as {kind:string;data:{cardId:string}}[]).filter(e=>e.kind==='pathChosen');
  expect(paths('commander')).toMatchObject([{data:{cardId:'z'}}]);
  expect(paths('observer').some(e=>e.data.cardId==='z')).toBeFalse();
  expect(projectEvents(restore(save(s,digest),reform,digest),'commander')).toEqual(projectEvents(s,'commander'));
});

test('KERNEL-001: fast key comparison agrees with UTF-8 on BMP, astral, shared prefixes and invalid surrogates',()=>{
  const encoder=new TextEncoder(),keys=['','a','a0','A','\0','é','e\u0301','楚','郡','\uFFFF','\uE000','🦊','a🦊','a\uE000','\ud800','\udc00','�'];
  for(const a of keys)for(const b of keys){
    const x=encoder.encode(a),y=encoder.encode(b);
    let i=0;while(i<x.length&&i<y.length&&x[i]===y[i])i++;
    expect(Math.sign(compare(a,b))).toBe(Math.sign((x[i]??-1)-(y[i]??-1)));
  }
});
