import {expect,test} from 'bun:test';
import {canonical} from '../engine/core/canonical.ts';
import {initControls} from '../engine/rules/conquest.ts';
import {economy,eraEquipment,initializeEraWorks,portBlocked} from '../engine/rules/economy.ts';
import type {NavyView} from '../engine/rules/navy.ts';
import type {Action,Context,Frame,Params} from '../protocol/domain.ts';
import {specs} from '../protocol/domains/economy.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {loadRuleset} from '../simulator/loader.ts';

const digest=(text:string)=>new Bun.CryptoHasher('sha256').update(text).digest('hex');
const rules=await loadRuleset('.','historical',digest);
const east='f552',west='f609',army='army.c14',other='army.c19';
function fixture(enabled=true,grain=100,allied=false){
  const {script}=chronicle(rules,[east,west]);
  const {cities,seats}=script.genesis;
  const city=(id:string)=>cities.find(c=>c.id===id)!;
  city('c14').grain=grain;
  if(allied)city('c15').ownerId=east;
  const w:Frame={...script.genesis,weekIndex:0,controls:initControls(cities),letters:{},remaining:[],rosters:script.rosters!};
  const s=economy.init(w);
  if(enabled)initializeEraWorks(s,w,rules.scenario!,rules.era!);
  const seat=(id:string)=>seats.find(a=>a.id===id)!;
  const totals=()=>({food:cities.reduce((v,c)=>v+c.grain,0)+economy.totals!(s).food!,
    gold:cities.reduce((v,c)=>v+c.gold,0)+economy.totals!(s).gold!});
  let seq=0;
  function apply(phase:Context['phase'],week:number,o:Action|null,reason?:string,extra:Partial<Context>={}){
    const ctx:Context={phase,weekIndex:week,world:w,orders:[],events:[],lockedIds:[],besiegedIds:[],hungryIds:[],
      actor:o?seat(o.seatId):null,states:{},...extra};
    const before=reason?canonical([s,w]):'',stock=totals();
    const result=economy.apply(s,ctx,o);
    expect(result.reject).toBe(reason);
    if(reason){expect(canonical([s,w])).toBe(before);expect(result.events).toEqual([]);}
    expect(totals()).toEqual({food:stock.food+(result.delta?.food??0),gold:stock.gold+(result.delta?.gold??0)});
    return result.events;
  }
  function order(week:number,actor:string,action:keyof typeof specs,args:Params,reason?:string,extra?:Partial<Context>){
    const o:Action={kind:'act',weekIndex:week,seatId:actor,sequence:seq,domain:'economy',action,args,intentId:`o.${seq++}`};
    apply(specs[action].phase,week,o,reason,extra);return o;
  }
  function naval(week:number,actor:string,operation:string,fleetId:string,targetId?:string,reason?:string,extra?:Partial<Context>){
    return order(week,actor,'naval',{operation,fleetId,...(targetId?{targetId}:{})},reason,extra);
  }
  const view=(actor=east)=>(economy.view(s,seat(actor),w,{policy:rules.gameplay!.policy!}) as {navy:NavyView}).navy;
  const tick=(phase:Context['phase'],week:number)=>apply(phase,week,null);
  function finish(week:number){for(const phase of ['W0','W1','W2','W5'] as const)tick(phase,week);}
  function learn(){
    for(const actor of [east,west])order(0,actor,'study',{nodeId:'boat1',method:'original'});
    for(let i=0;i<4;i++)finish(i);
  }
  return {s,w,view,order,naval,tick,finish,learn,apply,city};
}

test('ECO-014 / VIEW-001: only a qualified port and real issue allow detachment; no duplicated army or ship',()=>{
  const old=fixture(false);
  expect(old.view()).toBeUndefined();expect(portBlocked(old.s,'c19',west)).toBeFalse();
  old.naval(0,east,'build',army,'skiff','eraDisabled');
  const f=fixture(),bad='invalidNavalOrder';
  f.naval(0,east,'build',army,'skiff',bad);f.learn();
  f.naval(4,west,'build',army,'skiff',bad);
  f.naval(4,east,'detach',army,undefined,bad);
  f.naval(4,east,'build',army,'skiff','unitLocked',{lockedIds:[army]});
  f.naval(4,east,'build',army,'skiff','outOfScope',{states:{worksAccess:()=>false}});
  f.city('c14').trainingSite!.damaged=true;f.naval(4,east,'build',army,'skiff',bad);
  f.city('c14').trainingSite!.damaged=false;
  const before=structuredClone(f.w.rosters),gold=f.city('c14').gold;
  f.order(4,east,'equip',{unitId:army,cityId:'c14',gearId:'skiff'});
  const issue=f.s.works!.equipped[0]!.issueId;
  expect(eraEquipment(f.s,army).fleet?.id).toBe('skiff');
  expect(f.view().choices.some(c=>c.operation==='build'&&c.fleetId===army)).toBeFalse();
  const o=f.naval(4,east,'detach',army);
  expect(f.apply('W0',4,o)).toEqual([]);
  f.naval(4,east,'detach',army,undefined,bad);
  expect(eraEquipment(f.s,army)).toEqual({});expect(f.s.works!.equipped).toEqual([]);
  expect(f.s.navy!.fleets.map(f=>f.issueId)).toEqual([issue]);expect(f.w.rosters).toEqual(before);
  expect(f.city('c14')).toMatchObject({grain:76,gold:gold-180});
  expect(f.view(west).fleets).toEqual([]);expect(f.view(west).reports).toEqual([]);
  expect(canonical(f.view())).not.toContain('issueId');
  f.tick('C2',7);
});

test('ROUTE-001 / ECO-012: reject land and closed roads; W1 rechecks, W2 charges once, shipping and repair balance at C2',()=>{
  const f=fixture(true,100,true);f.learn();
  f.naval(4,east,'build',army,'skiff');f.finish(4);
  const id=f.view().fleets[0]!.id,road=f.w.roads.find(r=>r.from==='c14'&&r.to==='c15')!;
  const stock=f.city('c15').grain,gold=f.city('c15').gold;
  f.naval(5,east,'sail',id,'c13','invalidNavalOrder');
  road.open=false;f.naval(5,east,'sail',id,'c15','invalidNavalOrder');road.open=true;
  f.naval(5,east,'sail',id,'c15');expect(f.view().fleets[0]?.target).toBe('c15');
  road.open=false;f.finish(5);expect(f.view().fleets[0]).toMatchObject({city:'c14',food:24,strength:100});
  road.open=true;f.naval(6,east,'sail',id,'c15');f.finish(6);f.tick('W2',6);
  expect(f.view().fleets[0]).toMatchObject({city:'c15',food:22,strength:98});
  f.naval(7,east,'unload',id);f.naval(7,east,'repair',id,undefined,'fleetBusy');f.finish(7);
  expect(f.city('c15').grain).toBe(stock+22);f.tick('C2',7);
  f.naval(8,east,'sail',id,'c14','invalidNavalOrder');
  f.naval(8,east,'repair',id);expect(f.city('c15').gold).toBe(gold-2);
  f.naval(9,east,'supply',id);expect(f.city('c15').grain).toBe(stock-2);
  expect(f.view().fleets[0]).toMatchObject({strength:100,food:24});f.tick('C2',11);
});

test('WAR-003: no enemy ship required; actual garrison relief, withdrawal, shortage and irreversible sinking',()=>{
  const f=fixture(true,14);f.learn();f.naval(4,east,'build',army,'skiff');f.finish(4);
  const id=f.view().fleets[0]!.id,blocked=()=>portBlocked(f.s,'c19',west);
  f.naval(5,east,'sail',id,'c19');f.finish(5);
  f.naval(6,east,'blockade',id);f.finish(6);
  expect(blocked()).toBeTrue();expect(portBlocked(f.s,'c19',east)).toBeFalse();
  expect(f.view(west).ports).toContainEqual({city:'c19',blocked:true});
  expect(f.view(west).fleets).toEqual([]);expect(f.view(west).reports.at(-1)?.text).toContain('封锁');
  const gold=f.city('c19').gold;
  f.naval(7,west,'relieve',other,undefined,'unitLocked',{lockedIds:[other]});
  f.naval(7,west,'relieve',other);expect(blocked()).toBeFalse();expect(f.city('c19').gold).toBe(gold-20);
  f.finish(7);f.tick('C2',7);
  f.naval(8,east,'blockade',id);f.finish(8);expect(blocked()).toBeTrue();
  f.naval(9,east,'lift',id);f.finish(9);expect(blocked()).toBeFalse();
  f.naval(10,east,'blockade',id);f.finish(10);expect(blocked()).toBeTrue();
  f.finish(11);expect(blocked()).toBeFalse();f.tick('C2',11);
  f.naval(12,east,'sail',id,'c14','invalidNavalOrder');
  for(let week=12;week<=16;week++)f.finish(week);
  expect(f.view().fleets).toEqual([]);expect(f.view().reports.at(-1)?.text).toContain('沉没');
  expect(f.s.book.some(a=>a.id.startsWith('navy:'))).toBeFalse();f.tick('C2',19);
});

test('BTL-008/010: equal boats exchange simultaneous strikes, defender breaks blockade; no army casualties',()=>{
  const f=fixture();f.learn();const armyBefore=structuredClone(f.w.rosters);
  f.naval(4,east,'build',army,'skiff');f.naval(4,west,'build',other,'skiff');f.finish(4);
  const id=f.view().fleets[0]!.id;
  f.naval(5,east,'sail',id,'c19');f.finish(5);
  // 98 vs 100 after the sailing ration. At 100 permille, the two blows each round to ten.
  expect(f.view().fleets[0]?.strength).toBe(88);expect(f.view(west).fleets[0]?.strength).toBe(90);
  f.naval(6,east,'blockade',id);expect(portBlocked(f.s,'c19',west)).toBeTrue();
  f.finish(6);expect(portBlocked(f.s,'c19',west)).toBeFalse();
  expect(f.view().fleets[0]?.strength).toBe(77);expect(f.view(west).fleets[0]?.strength).toBe(81);
  expect(f.tick('W5',6)).toEqual([]);expect(f.w.rosters).toEqual(armyBefore);
  f.naval(7,east,'sail',id,'c14');f.finish(7);f.naval(8,east,'repair',id);
  expect(f.view().fleets[0]).toMatchObject({city:'c14',strength:100});f.tick('C2',11);
});
