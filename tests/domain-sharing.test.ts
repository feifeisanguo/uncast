import {expect,test} from 'bun:test';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import {advance,advanceBy,createWorld,restore,save} from '../engine/core/kernel.ts';
import {domainInputs} from '../engine/core/queries.ts';
import {initControls} from '../engine/rules/conquest.ts';
import {life,type LifeState} from '../engine/rules/life.ts';
import {draftPolitics,openPoliticalWeek,politics} from '../engine/rules/politics.ts';
import type {Action,Context,Frame,Params} from '../protocol/domain.ts';
import type {Phase,Script} from '../protocol/model.ts';
import {digest} from '../simulator/cli.ts';
import {labScript,parseLabArgs} from '../simulator/lab.ts';
import {loadRuleset} from '../simulator/loader.ts';

const rules=await loadRuleset('.','standard',digest);
const season:Script=await Bun.file('scenarios/season.json').json();
function frame(script=season):Frame {
  const g=structuredClone(script.genesis);
  return {...g,weekIndex:0,letters:{},controls:initControls(g.cities),rosters:structuredClone(script.rosters??[]),
    remaining:g.seats.map(s=>({seatId:s.id,points:s.weeklyActionLimit}))};
}
function context(world:Frame,phase:Phase,weekIndex=0,domains:Record<string,unknown>={}):Context {
  return {world,phase,weekIndex,actor:world.seats[0]!,states:domainInputs('life',domains,{gameplay:rules.gameplay},[]),
    orders:[],events:[],lockedIds:[],hungryIds:[],besiegedIds:[]};
}
function order(c:Context,action:string,args:Params,domain='life'):Action {
  return {kind:'act',domain,action,args,weekIndex:c.weekIndex,seatId:c.actor!.id,intentId:action,sequence:1};
}
function opened(world:Frame) {
  return deepFreeze(life.apply(deepFreeze(life.init(world)),context(world,'M0'),null).state);
}

test('LIFE-001: 1448 rows shared on quiet W0/W5; a single fact detaches exactly one',()=>{
  const world=deepFreeze(frame(labScript(parseLabArgs(['--cities','50','--people','1448','--factions','8','--seed','d4.test']))));
  const before=opened(world),domains={war:{campaigns:[]},politics:{suspended:[]}};
  expect(before.lives).toHaveLength(1448);
  const start=deepFreeze(life.apply(before,context(world,'W0',0,domains),null).state);
  const c=context(world,'W5',0,domains);
  const end=life.apply(start,c,null).state;
  expect(start.lives).toBe(before.lives);expect(end.lives).toBe(start.lives);
  expect(end.lastAttrition).toBe(0);expect(before.lastAttrition).toBe(-1);
  const fact={ledger:'relationship' as const,kind:'seasonFactConfirmed',data:{characterId:'p1447',pathId:'martial',seasonId:0,sourceEventId:'hit'}};
  const changed=life.apply(start,{...c,events:[fact,fact]},null).state;
  expect(changed.lives.filter((l,i)=>l===start.lives[i])).toHaveLength(1447);
  expect(changed.lives.at(-1)!.facts).toHaveLength(1);
  expect(changed.lives.at(-1)!.offers).toBe(start.lives.at(-1)!.offers);
  expect(start.lives.at(-1)!.facts).toEqual([]);
});

test('LIFE-005: a non-actor suspension follows the current binding, not a cached seat; rejection discards facts',()=>{
  const world=frame(),before=opened(world),old=world.seats[1]!,next=world.seats[2]!;
  const domains={politics:{suspended:[{seatId:old.id,characterId:old.characterId}]}};
  const c=context(world,'W0',0,domains),preset=order(c,'preset',{first:'b'});
  const denied=life.apply(before,c,order(c,'bequeath',{heirId:old.characterId!}));
  expect(denied.reject).toBe('unavailable');expect(denied.state).toBe(before);expect(denied.events).toEqual([]);
  const s=deepFreeze(life.apply(before,c,preset).state);
  expect(s.lives[1]!.suspended).toBeTrue();expect(s.lives[2]).toBe(before.lives[2]);
  expect(life.apply(s,c,preset).state).toBe(s);
  expect(life.apply(s,c,{...preset,args:{first:'a'}}).reject).toBe('ID_CONFLICT');
  [old.characterId,next.characterId]=[next.characterId!,old.characterId!];
  const rebound=life.apply(s,context(world,'W0',1,domains),null).state;
  expect(rebound.lives[1]!.suspended).toBeFalse();expect(rebound.lives[2]).toBe(s.lives[2]);
  const campaign=context(world,'W5',1,{war:{campaigns:[{seatId:old.id,ended:false}]}});
  const held=deepFreeze(life.apply(rebound,campaign,null).state);
  expect(held.lives[2]!.suspended).toBeTrue();expect(held.lives[1]).toBe(rebound.lives[1]);
  delete old.characterId;
  expect(life.apply(held,campaign,null).state.lives[2]!.suspended).toBeFalse();
});

test('LIFE-004/005: C1 transfers one relic; frozen claims are sorted without rewriting the prior seat or offer',()=>{
  const world=frame(),heir=world.seats[2]!;
  heir.controller='ai';
  const s=opened(world),pick=context(world,'C5',11);
  const closed=deepFreeze(life.apply(s,pick,null).state);
  const c=context(world,'W0',12),gift=order(c,'bequeath',{heirId:heir.characterId!,relicId:'token.actor.commander'});
  const given=deepFreeze(life.apply(closed,c,gift).state);
  const death=context(world,'C1',15),queued=deepFreeze(life.apply(given,death,order(death,'trialDeath',{confirm:true})).state);
  const archived=deepFreeze(life.apply(queued,death,null).state);
  expect(queued.lives[0]!.relicIds).toEqual(['token.actor.commander']);
  expect(archived.lives[0]!.relicIds).toEqual([]);expect(archived.lives[1]).toBe(queued.lives[1]);
  expect(archived.lives[2]!.relicIds).toEqual(['token.actor.scribe','token.actor.commander']);
  const w0=context(world,'W0',16),claim=order(w0,'resume',{characterId:heir.characterId!});
  const claimed=deepFreeze(life.apply(archived,w0,claim).state);
  const changed=life.apply(claimed,w0,null).state;
  expect(world.seats[0]!.characterId).toBe('actor.scribe');expect(heir.characterId).toBeUndefined();
  expect(claimed.claims).toHaveLength(1);expect(changed.claims).toEqual([]);
  expect(changed.lives).toBe(archived.lives);
  expect(life.view(changed,world.seats[0]!,world)).toMatchObject({characterId:'actor.scribe',offers:[]});
});

test('G42: invalid answer publishes nothing; closing one frozen offer cannot settle a sibling candidate',()=>{
  const world=deepFreeze(frame()),s=opened(world),c=context(world,'C5',11);
  const invalid=life.apply(s,c,order(c,'choose',{cardId:'x'}));
  expect(invalid.reject).toBe('invalidChoice');expect(invalid.state).toBe(s);expect(invalid.events).toEqual([]);
  const locked=life.apply(s,c,order(c,'choose',{cardId:'b'}));
  const offer=locked.state.lives[0]!.offers[0]!;
  const notice=locked.events.find(e=>e.kind==='pathsOffered')!.data as {options:{options:string[]}[]};
  notice.options[0]!.options.length=0;
  expect(offer.cards[0]!.options).toEqual(['advance']);
  const candidate=deepFreeze(locked.state),closed=life.apply(candidate,c,null);
  expect(closed.state.lives[0]!.offers[0]).not.toBe(offer);
  expect(closed.state.lives[0]!.ranks.civil).toBe(1);expect(offer.settled).toBeFalse();
  expect(candidate.lives[0]!.ranks.civil).toBe(0);expect(s.lives[0]!.deckIndex).toBe(0);
  expect(life.apply(candidate,c,null)).toEqual(closed);
  expect(life.apply(deepFreeze(closed.state),c,null).events).toEqual([]);
});

test('ROLE-001/004/008: W0 batch and nested M4 vote own their writes; W5 shares authority',()=>{
  const world=frame(),m0=context(world,'M0');
  const genesis=deepFreeze(politics.init(world));
  const pools=deepFreeze(politics.apply(draftPolitics(genesis,'M0'),m0,null).state);
  const c=context(world,'W0'),week=draftPolitics(pools,'W0');
  expect(week.authority).toBe(pools.authority);
  openPoliticalWeek(week,c);expect(week.authority).not.toBe(pools.authority);
  const original=deepFreeze(week),batch=draftPolitics(original,'W0','pacify');
  expect(politics.apply(batch,c,order(c,'pacify',{cityId:'C'},'politics')).reject).toBeUndefined();
  expect(politics.apply(batch,c,order(c,'propose',{motionId:'m',topic:'pacify',cityId:'C'},'politics')).reject).toBeUndefined();
  expect(original.motions).toEqual([]);expect(original.relief).toEqual([]);
  expect(batch.pools[0]!.factionQuota).toBe(original.pools[0]!.factionQuota-1);
  const base=deepFreeze(batch),m4=context(world,'M4',4),vote=draftPolitics(base,'M4','vote');
  expect(politics.apply(vote,m4,order(m4,'vote',{motionId:'m',choice:'yes'},'politics')).reject).toBeUndefined();
  expect(vote.motions[0]!.electors[0]!.choice).toBe('yes');expect(base.motions[0]!.electors[0]!.choice).toBeNull();
  const w5=politics.apply(draftPolitics(base,'W5'),context(world,'W5'),null).state;
  expect(w5.relief[0]!.recorded).toBeTrue();expect(base.relief[0]!.recorded).toBeFalse();
  expect(w5.authority).toBe(base.authority);expect(w5.motions).toBe(base.motions);expect(w5.receipts).toBe(base.receipts);
});

test('SAVE-001: reversing and restoring from an open eight-domain week preserves commits and frozen life rows',()=>{
  const start=advanceBy(createWorld(season,rules,digest),6,digest),before=start.candidate!.state.domains.life as LifeState;
  const archive=save(start,digest),restored=restore(JSON.parse(canonical(archive)),rules,digest);
  const forward=advanceBy(start,6,digest);
  let reverse=restored;
  for(let i=0;i<6;i++) reverse=advance(reverse,digest,'reverse');
  expect(reverse.commits).toEqual(forward.commits);expect(reverse.state).toEqual(forward.state);
  expect((forward.state.domains.life as LifeState).lives).toBe(before.lives);
  expect(before.lastAttrition).toBe(-1);
  expect(()=>restore({...archive,manifestHash:'wrong'},rules,digest)).toThrow('RULESET_MISMATCH');
});
