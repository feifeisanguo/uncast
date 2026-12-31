import {expect,test} from 'bun:test';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import {briefing} from '../engine/core/briefing.ts';
import {advanceBy,createWorld,enqueue,project,restore,save,schedule} from '../engine/core/kernel.ts';
import {domainFrame} from '../engine/core/slices.ts';
import {initControls} from '../engine/rules/conquest.ts';
import {initializeEraLife,life,lifeView,type LifeState} from '../engine/rules/life.ts';
import type {Context,Frame} from '../protocol/domain.ts';
import type {Person} from '../protocol/plugin.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {currentNames,historyReport} from '../simulator/dynasty/history.ts';
import {loadRuleset} from '../simulator/loader.ts';

const digest=(text:string)=>Bun.SHA256.hash(text,'hex');
const rules=await loadRuleset('.','historical',digest);
const scenario=rules.scenario!,people=rules.register!,months=rules.era!.months;
const {script,units}=chronicle(rules,['f609']);
const original=new Map(units.map(u=>[u.id,u.name]));
const member=(id:number)=>people.find(p=>p.id===id)!;
const cohort=['174','257','569','622','661','662','666','692','748','609','764'];
const closingMonths=[2,3,4,5,6,8,9,10,11,12,12];
const lifeOf=(session:ReturnType<typeof createWorld>)=>session.state.domains.life as LifeState;
function setup(pool:readonly Person[]=people,reverse=false) {
  const world:Frame={...structuredClone(script.genesis),weekIndex:0,letters:{},rosters:[],
    remaining:script.genesis.seats.map(a=>({seatId:a.id,points:5})),controls:initControls(script.genesis.cities)};
  if(reverse) {world.seats.reverse();world.units.reverse();}
  const state=life.init(world);
  const before=canonical([world,scenario,pool]);
  initializeEraLife(state,domainFrame(world,'life'),scenario,pool,months);
  expect(canonical([world,scenario,pool])).toBe(before);
  const seat=world.seats.find(a=>a.id==='f609')!;
  const h={world,seat,state,
    context(phase:Context['phase'],weekIndex:number):Context {
      return {phase,weekIndex,actor:null,world:domainFrame(world,'life'),orders:[],events:[],lockedIds:[],besiegedIds:[],hungryIds:[],
        states:{paths:rules.gameplay!.paths!}};
    },
    run(phase:Context['phase'],week:number) {
      const result=life.apply(h.state,h.context(phase,week),null);
      h.state=result.state;return result.events;
    },
    view(){return lifeView(h.state,seat,domainFrame(world,'life','view'));},
    era(){const v=h.view();if(!('era' in v)) throw Error('MISSING_ERA');return v.era;},
  };
  return h;
}

test('LIFE-001 / VIEW-001: opt-in only, read-only register and views; no timetable or locations',async()=>{
  const yellow=await loadRuleset('.','yellow',digest);
  const old=createWorld(script,yellow,digest);
  expect(old.state.domains.life).not.toHaveProperty('era');
  expect(old.state.domains.life).toMatchObject({deadlineMonth:36});
  expect(project(old,'f609').domains.life).not.toHaveProperty('era');
  expect(()=>restore(save(old,digest),rules,digest)).toThrow('RULESET_MISMATCH');
  const december=advanceBy(old,11*schedule.length,digest);
  expect(project(december,'f609').domains.life).toMatchObject({characterId:'609'});
  expect(lifeOf(december).era).toBeUndefined();
  const h=setup();h.run('M0',0);
  expect(h.state.deadlineMonth).toBe(360);
  const e=h.era();
  expect(Object.keys(e).sort()).toEqual(['arrivals','commanders','records','ruler','year']);
  expect(e).toMatchObject({year:184,ruler:'609',records:[]});
  expect(e.arrivals).toHaveLength(237);
  expect(e.arrivals).toContain('609');
  for(const id of ['948','10001','187','441']) expect(e.arrivals).not.toContain(id);
  expect(e.commanders).toHaveLength(60);
  for(const c of scenario.cities) expect(e.commanders).toContainEqual({unitId:`army.${c.id}`,personId:c.id==='c37'?null:String(c.generalId)});
  const view=h.view(),before=canonical(h.state);
  if(!('era' in view)||!('flags' in view)) throw Error('MISSING_JOURNAL');
  view.era.arrivals.length=0;view.era.commanders[0]!.personId='441';view.flags.push('fake');
  expect(canonical(h.state)).toBe(before);
  const rejected=life.apply(h.state,{...h.context('C1',3),actor:h.seat},
    {kind:'act',domain:'life',action:'trialDeath',args:{confirm:true},weekIndex:3,seatId:'f609',intentId:'test',sequence:1});
  expect(rejected.reject).toBe('outOfScope');expect(rejected.state).toBe(h.state);
  expect(canonical(h.state)).toBe(before);
});

test('CLOCK-001 / SAVE-001: W6 through C1–C6, replay pending C1, successor continues for two years',()=>{
  let session=createWorld(script,rules,digest);
  for(let month=2;month<12;month++) {
    session=advanceBy(session,schedule.length,digest);
    const era=lifeOf(session).era!;
    expect(era.records.map(r=>r.personId)).toEqual(cohort.slice(0,closingMonths.filter(m=>m<=month).length));
    expect(era.commanders.find(c=>c.unitId==='army.c19')!.personId).toBe(month<5?'622':'958');
    expect(era.commanders.find(c=>c.unitId==='army.c6')!.personId).toBe('609');
  }
  const w6=advanceBy(session,schedule.length-6,digest);
  expect(w6.state.weekIndex).toBe(44);
  const before=project(w6,'f609');
  expect(before.domains.life).toMatchObject({characterId:'609',era:{year:184,ruler:'609'}});
  expect(lifeOf(w6).era!.records).toHaveLength(9);
  expect(currentNames(briefing(w6,'f609'),people,original).get('army.c6')).toBe('张角');
  const pending=advanceBy(w6,1,digest);
  const candidate=pending.candidate!.state.domains.life as LifeState;
  expect(candidate.era!.records.map(r=>r.personId)).toEqual(cohort);
  expect(candidate.era!.year).toBe(184);
  session=w6;
  for(const phase of ['C1','C2','C3','C4','C5'] as const) {
    expect(schedule[session.steps%schedule.length]).toBe(phase);
    session=advanceBy(session,1,digest);
    expect(project(session,'f609')).toEqual(before);
    expect(session.commits).toBe(w6.commits);
  }
  const live=advanceBy(session,1,digest);
  const replay=advanceBy(restore(JSON.parse(canonical(save(pending,digest))),rules,digest),5,digest);
  expect(replay.commits.at(-1)).toEqual(live.commits.at(-1));
  expect(project(replay,'f609')).toEqual(project(live,'f609'));
  const close=live.commits.at(-1)!;
  expect(close.weekRefs).toEqual(w6.commits.slice(-4).map(c=>c.hash));
  expect(close.events.filter(e=>e.kind==='lifeArchived')).toMatchObject([{phase:'C1',data:{characterId:'609',heirId:null}}]);
  const lifeState=lifeOf(live),records=lifeState.era!.records;
  expect(records.map(x=>x.personId)).toEqual(cohort);
  expect(records.map(x=>x.month)).toEqual(closingMonths);
  for(const r of records) {
    expect(r.year).toBe(184);
    expect(r.cause).toMatch(/^演义 · (寿终|任内病故|军中病故|急病身故|病故)$/);
    expect(member(Number(r.personId)).faction).toBe('黄巾');
    expect(cohort).not.toContain(r.successorId);
  }
  const book=briefing(live,'f609');
  expect(historyReport(book,people).history!.people.find(p=>p.id===609)).toMatchObject({ruler:false,commander:false,
    death:{year:184,month:12,cause:'演义 · 任内病故',successor:{id:238,name:'严政'}}});
  const field=lifeState.era!.commanders.find(c=>c.unitId==='army.c6')!;
  expect(field.personId).not.toBeNull();expect(field.personId).not.toBe('238');
  const names=currentNames(book,people,original);
  expect(names.get('army.c6')).toBe(member(Number(field.personId)).name);
  expect([...names.values()]).not.toContain('张角');
  expect(live.state.seats.find(a=>a.id==='f609')).toMatchObject({characterId:'238',role:'ruler',controller:'human',factionId:'f609',politics:36});
  expect(project(live,'f609').domains.life).toMatchObject({era:{year:185,ruler:'238'},characterId:'238',offers:[],flags:[],relicIds:[]});
  const orders=enqueue(live,[{kind:'act',domain:'life',action:'preset',args:{first:'a'},weekIndex:44,seatId:'f609',intentId:'continued',sequence:1}],digest);
  const next=advanceBy(orders,12,digest);
  expect(project(next,'f609')).toMatchObject({remaining:8,domains:{life:{characterId:'238',preset:['a'],relicIds:['token.238']}}});
  expect(lifeState.lives.find(l=>l.id==='609')!.deathEventId).not.toBeNull();
  expect(project(w6,'f609')).toEqual(before);
  const end=advanceBy(next,24*schedule.length-next.steps,digest);
  expect(end.state.weekIndex).toBe(96);expect(end.commits).toHaveLength(120);
  expect(end.commits.filter(c=>c.kind==='month')).toHaveLength(24);
  const era=lifeOf(end).era!;
  expect(era.year).toBe(186);expect(era.records).toEqual(records);
  const journal=project(end,'f609').domains.life as {era:{arrivals:string[]};offers:{offerId:string}[]};
  expect(journal.era.arrivals).toHaveLength(244);
  expect(journal.era.arrivals).toContain('187');expect(journal.era.arrivals).toContain('67');
  expect(journal.era.arrivals).not.toContain('441');
  expect(journal.offers.map(o=>o.offerId)).toEqual(['path.3.238','path.4.238','path.5.238','path.6.238','path.7.238']);
  expect([...currentNames(briefing(end,'f609'),people,original).values()]).not.toContain('张角');
  const loaded=restore(JSON.parse(canonical(save(end,digest))),rules,digest);
  expect(loaded.commits.at(-1)!.hash).toBe(end.commits.at(-1)!.hash);
  expect(project(loaded,'f609')).toEqual(project(end,'f609'));
},90000);

test('LIFE-004: simultaneous AI and human deaths, same-batch bequest, reversal and future-year differential',()=>{
  const pool=people.map(p=>p.id===132?{...p,deathYear:184}:p);
  const a=setup(pool),b=setup(pool.map(p=>p.id===238?{...p,deathYear:185}:p).reverse(),true);
  for(const h of [a,b]) {
    h.run('M0',0);
    for(let week=3;week<=39;week+=4) {h.run('C1',week);h.run('C5',week);h.run('C6',week);}
    const row=h.state.lives.find(l=>l.id==='609')!;
    row.bequest={heirId:'132',relicId:'token.609',flagId:null};row.suspended=true;
    h.world.units.find(u=>u.id==='army.c6')!.cityId='c7';
  }
  expect(a.view()).toEqual(b.view());
  const prior=deepFreeze(a.state),oldSeat={...a.seat};
  const {seats,remaining,...other}=a.world;
  deepFreeze(other);
  const events=a.run('C1',43);b.run('C1',43);
  expect(a.era()).toEqual(b.era());
  expect(prior.era!.records).toHaveLength(9);
  expect(events.filter(e=>e.kind==='lifeArchived')).toHaveLength(2);
  expect(a.state.lives.find(l=>l.id==='609')!.relicIds).toEqual(['token.609']);
  expect(a.run('C1',43)).toEqual([]);
  expect(a.world).toEqual({...other,seats,remaining});
  expect(lifeView(a.state,oldSeat,a.world)).not.toHaveProperty('flags');
  const e=a.era(),ai=seats.find(s=>s.id==='f132')!;
  expect(ai).toMatchObject({factionId:'f132',role:'ruler',controller:'ai',weeklyActionLimit:8});
  expect(e.year).toBe(184);expect(e.arrivals).not.toContain('187');
  expect(e.records).toHaveLength(12);
  expect(e.records.find(r=>r.personId==='609')!.successorId).toBe('238');
  expect(e.records.find(r=>r.personId==='132')!.successorId).toBe(ai.characterId!);
  expect(ai.characterId).toBe('42');
  const posted=scenario.cities.map(c=>String(c.generalId));
  const assigned=[...e.commanders.filter(c=>c.personId&&!posted.includes(c.personId)).map(c=>c.personId),ai.characterId,e.ruler];
  expect(assigned).toHaveLength(10);
  expect(new Set(assigned).size).toBe(assigned.length);
  for(const id of assigned) {expect(e.arrivals).toContain(id!);expect(posted).not.toContain(id!);}
  for(const r of e.records) {
    expect(r.year).toBe(184);
    expect(r.cause).toMatch(/^演义 · (寿终|任内病故|军中病故|急病身故|病故)$/);
    expect(e.records.some(d=>d.personId===r.successorId)).toBe(false);
    expect(e.arrivals).not.toContain(r.personId);
    expect(e.commanders.some(c=>c.personId===r.personId)).toBe(false);
  }
  a.run('C6',43);b.run('C6',43);
  expect(a.era().arrivals).toContain('187');expect(a.era()).toEqual(b.era());
  a.run('M0',44);a.run('C5',47);
  expect(a.state.lives.find(l=>l.id==='238')!.offers.map(o=>o.offerId)).toEqual(['path.3.238']);
  for(const h of [a,b]) {
    for(let week=47;week<=91;week+=4) h.run('C1',week);
  }
  expect(a.era().ruler).toBe('238');expect(b.era().ruler).not.toBe('238');
  expect(b.era().records.find(r=>r.personId==='238')!.successorId).toBe(b.era().ruler);
});

test('LIFE-004: an earlier death cannot bequeath to a later death in the same year',()=>{
  const h=setup(people.map(p=>p.id===132||p.id===238?{...p,deathYear:185}:p));
  for(let week=3;week<=43;week+=4) {h.run('C1',week);h.run('C6',week);}
  h.run('M0',44);
  const owner=h.state.lives.find(l=>l.id==='238')!;
  owner.bequest={heirId:'132',relicId:'token.238',flagId:null};
  for(let week=47;week<=71;week+=4) h.run('C1',week);
  expect(h.era().records.at(-1)).toMatchObject({personId:'238',year:185,month:7});
  expect(h.era().arrivals).toContain('132');
  expect(h.state.lives.find(l=>l.id==='132')!.relicIds).not.toContain('token.238');
  expect(h.state.lives.find(l=>l.id==='238')!.relicIds).toContain('token.238');
});

test('LIFE-006: no borrowing an incumbent, a duplicate name or next year’s arrival; keep office acting',()=>{
  const h=setup([...script.genesis.seats.filter(s=>s.characterId).map(s=>member(Number(s.characterId))),
    member(149),{...member(238),name:member(149).name},member(187)]);
  h.run('C1',43);
  expect(h.seat).toEqual({id:'f609',controller:'human',role:'ruler',cityId:'c6',factionId:'f609',weeklyActionLimit:8});
  expect(h.view()).toMatchObject({mode:'acting',era:{ruler:null}});
  expect(h.era().commanders.find(c=>c.unitId==='army.c6')!.personId).toBeNull();
  expect(h.era().records[0]!.successorId).toBeNull();
  h.run('C6',43);h.run('C1',47);
  expect(h.era().ruler).toBe('187');
  expect(h.era().records[0]!.successorId).toBeNull();
});

test('LIFE-004/007: every admitted historical life closes exactly once in its original year; no 36-month cutoff',()=>{
  const h=setup();
  const accepted=people.filter(p=>p.faction!=='古武将'&&p.id!==948);
  expect(accepted).toHaveLength(803);
  for(let year=184;year<=305;year++) {
    const week=43+48*(year-184);
    for(let w=year===184?3:week-44;w<=week;w+=4) {h.run('C1',w);h.run('C6',w);}
    const e=h.era();
    expect(e.year).toBe(year+1);
    expect(e.arrivals).toEqual(accepted.filter(p=>p.appearYear<=year+1&&p.deathYear>year).map(p=>String(p.id)));
    const annual=e.records.filter(r=>r.year===year);
    expect(annual.map(r=>Number(r.personId)).sort((a,b)=>a-b)).toEqual(accepted.filter(p=>p.deathYear===year).map(p=>p.id));
    for(const r of annual) if(r.successorId) {
      const successor=member(Number(r.successorId));
      expect(successor.appearYear).toBeLessThanOrEqual(year);expect(successor.deathYear).toBeGreaterThan(year);
    }
    const ids=e.commanders.flatMap(c=>c.personId?[c.personId]:[]);
    expect(new Set(ids.map(id=>member(Number(id)).name)).size).toBe(ids.length);
    expect(ids.every(id=>e.arrivals.includes(id))).toBe(true);
    if(year===186) {h.run('C6',143);expect(h.state.world?.status).toBe('continuing');}
    if(year===213) {h.run('C6',1439);expect(h.state.world).toMatchObject({status:'deadline',monthId:360});}
  }
  expect(h.era().records).toHaveLength(803);expect(h.era().ruler).toBeNull();
});
