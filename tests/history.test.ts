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
