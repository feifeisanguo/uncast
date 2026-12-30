import {expect,test} from 'bun:test';
import {canonical} from '../engine/core/canonical.ts';
import {createWorld,advanceBy} from '../engine/core/kernel.ts';
import {domainFrame,domainNotices} from '../engine/core/slices.ts';
import {runModules,type HostFrame} from '../engine/core/modules.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';
import type {Action} from '../protocol/domain.ts';
import type {Script} from '../protocol/model.ts';
import type {PoliticsState} from '../engine/rules/politics.ts';

const rules=await loadRuleset('.','standard',digest);
const script:Script=await Bun.file('scenarios/season.json').json();
const open=advanceBy(createWorld({...script,intents:[]},rules,digest),6,digest).candidate!.state;
function run(world:HostFrame,orders:Action[]){
  return runModules(world,{orders,phase:'W0',weekIndex:0,digest,states:{},events:[],lockedIds:[],besiegedIds:[],hungryIds:[]},
    {...open.balances},'orders');
}
const report:Action={kind:'act',seatId:'commander',domain:'intel',action:'report',intentId:'file',sequence:1,weekIndex:0,
  args:{cityId:'B',pageId:'page',voucherId:'v',reported:2,difficulty:5}};
const inquire:Action={...report,action:'inquire',sequence:2,intentId:'ask',batchId:'pair',args:{cityId:'B',caseId:'page',method:'covert'}};
const quota=(world:HostFrame)=>(world.domains.politics as PoliticsState).pools.find(p=>p.factionId==='north')!.factionQuota;

test('KERNEL-001: init, execution and projection have different world and event grants',()=>{
  expect(Object.keys(domainFrame(open,'intel','init'))).toEqual(['seats']);
  expect(Object.keys(domainFrame(open,'life','view'))).toEqual(['seats']);
  for(const id of Object.keys(open.domains))for(const mode of ['init','apply','view'] as const){
    const frame=domainFrame(open,id,mode);
    expect(Object.isFrozen(frame)).toBeTrue();
    for(const key of ['domains','court','worldSeed','initiative','visibility','aiMemory','shipments','encounters'])expect(key in frame).toBeFalse();
  }
  const hit={kind:'battleRound',ledger:'material' as const,data:{}};
  expect(domainNotices('intel',[hit])).toEqual([]);
  expect(domainNotices('life',[hit])).toEqual([hit]);
  expect(()=>domainFrame(open,'unknown')).toThrow('UNKNOWN_DOMAIN');
});

test('INTENT-001: late rejection discards a linked political debit, then retry detaches just the writers',()=>{
  const world={...open};
  expect(run(world,[report]).map(e=>e.kind)).toContain('accepted');
  expect(world.domains.intel).not.toBe(open.domains.intel);
  for(const id of Object.keys(open.domains).filter(x=>x!=='intel'))expect(world.domains[id]).toBe(open.domains[id]);
  const old={...world},before=canonical(old),points=old.remaining.find(w=>w.seatId==='commander')!.points;
  const bad={...inquire,sequence:3,intentId:'absent',args:{...inquire.args,caseId:'missing'}};
  expect(run(world,[bad,inquire]).map(e=>e.kind)).toEqual(['rejected','rejected']);
  expect(world.domains).toBe(old.domains);expect(world.remaining).toBe(old.remaining);
  expect(canonical(world)).toBe(before);
  expect(run(world,[inquire]).map(e=>e.kind)).toContain('accepted');
  expect(quota(world)).toBe(quota(old)-1);expect(canonical(old)).toBe(before);
  expect(world.remaining.find(w=>w.seatId==='commander')!.points).toBe(points-1);
  expect(world.remaining.find(w=>w.seatId==='observer')).toBe(old.remaining.find(w=>w.seatId==='observer'));
  for(const key of ['cities','units','rosters','roads','letters','controls','seats'] as const)expect(world[key]).toBe(old[key]);
  for(const id of Object.keys(open.domains).filter(x=>!['intel','politics'].includes(x)))expect(world.domains[id]).toBe(old.domains[id]);
});

test('BTL-016: retirement replaces only its own rows and never mutates a frozen opening roster',()=>{
  const world={...open},before=canonical(open);
  const retire=script.intents.find((i):i is Action=>i.kind==='act'&&i.action==='retire')!;
  expect(run(world,[retire]).map(e=>e.kind)).toContain('accepted');
  expect(canonical(open)).toBe(before);
  expect(world.cities.find(c=>c.id==='C')).not.toBe(open.cities.find(c=>c.id==='C'));
  expect(world.cities.find(c=>c.id==='A')).toBe(open.cities.find(c=>c.id==='A'));
  expect(world.rosters.find(r=>r.unitId==='raiders')).toBe(open.rosters.find(r=>r.unitId==='raiders'));
  expect(world.units.find(u=>u.id==='raiders')).toBe(open.units.find(u=>u.id==='raiders'));
});
