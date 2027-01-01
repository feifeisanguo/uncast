import { expect, test } from 'bun:test';
import { Room } from '../engine/core/room.ts';
import { chronicle } from '../simulator/chronicle.ts';
import { digest } from '../simulator/cli.ts';
import { loadDynasty } from '../simulator/dynasty.ts';
import { worksOrders, worksReport } from '../simulator/dynasty/works.ts';
import { loadRuleset } from '../simulator/loader.ts';
import type { Choice, Front } from '../web/campaign.ts';
import { orderIndex, retainOrders } from '../web/campaign/orders.ts';
import { worksPanel } from '../web/works.ts';

const seat='f609';
const historical=await loadDynasty('.','historical');
function campaign(){
  const host=historical.start([seat],false,0);
  let game=host.view(seat,0);
  function lock(...picks:Choice[]){
    game=host.lock(seat,game.window,picks.map(({id})=>({id})),0);
    return game;
  }
  function next(...picks:Choice[]){
    lock(...picks);
    // Battles triggered by other seats may precede the next strategy window.
    while(game.phase==='battle')lock();
    return game;
  }
  return {get game(){return game;},lock,next};
}
function choose(game:Front,name:string,unit?:string){
  const choice=game.choices.find(c=>c.name.includes(name)&&(!unit||c.unit===unit));
  if(!choice)throw Error(`未收到候选 ${name} / ${game.phase} / ${game.week}`);
  return choice;
}

test('VIEW-001 / ECO-014: 旧局无工艺；六链只列本席场地，月令互斥，首周发布前不抢跑',async()=>{
  const old=(await loadDynasty('.','yellow')).start([seat],false,0).view(seat,0);
  expect(old).not.toHaveProperty('works');
  expect(worksPanel(old)).toBeUndefined();
  expect(old.choices.some(c=>['研习','军备'].includes(c.group))).toBeFalse();
  const c=campaign(),panel=worksPanel(c.game)!;
  expect([...panel.chains.keys()].sort()).toEqual(['山战','强弩','抢渡','造船','重甲','骑射']);
  for(const chain of panel.chains.values()){
    expect(chain).toHaveLength(3);
    expect(chain.map(n=>n.prerequisite)).toEqual([null,chain[0]!.id,chain[1]!.id]);
    expect(panel.study.some(c=>c.name.includes(chain[0]!.name))).toBeTrue();
  }
  expect(panel.study).toHaveLength(6);
  expect(panel.arms).toEqual([]);
  const boat=c.game.works!.gear.find(g=>g.id==='skiff')!;
  expect(boat).toMatchObject({gold:180,technology:'boat1',kind:'fleet',unlocked:false});
  expect(boat.cities.map(s=>s.id).sort()).toEqual(['c17','c19','c20']);
  const first=choose(c.game,'轻舟操桨'),second=choose(c.game,'负粮越岭');
  expect(orderIndex(c.game,[{id:first.id}],second)).toBe(0);
  expect(retainOrders(c.game,[{id:first.id},{id:second.id}])).toEqual([{id:first.id}]);
  expect(()=>c.lock(first,second)).toThrow('CONFLICT');
  const pending=c.lock(first);
  expect(pending.phase).toBe('week');
  expect(worksPanel(pending)).toMatchObject({study:[],arms:[]});
  expect(pending.works!.nodes.find(n=>n.id==='boat1')).toMatchObject({active:false,progress:0});
  expect(worksPanel(c.next())!.active).toMatchObject({id:'boat1',progress:25,cost:100});
});

test('ECO-014 / W0: 真实月令研习、移驻、造走舸、同城调舰，始终只有一份舰船',()=>{
  const c=campaign();
  c.lock(choose(c.game,'轻舟操桨'));
  const march=c.game.choices.find(o=>o.unit==='army.c20'&&o.target==='c19'&&o.name==='移驻')!;
  expect(march).toBeDefined();
  c.next(march);
  for(let week=1;week<=3;week++){
    expect(worksPanel(c.game)!.arms).toEqual([]);
    expect(worksPanel(c.game)!.active?.progress).toBe(25*week);
    c.next();
  }
  expect(c.game.phase).toBe('month');
  expect(worksPanel(c.game)!.completed).toBe(1);
  expect(c.game.choices.some(o=>o.name.includes('轻舟操桨'))).toBeFalse();
  c.lock(choose(c.game,'蒙皮护舷'));
  const build=choose(c.game,'造船 · 走舸','army.c19');
  expect(build).toMatchObject({city:'c19',group:'军备'});
  expect(build.hint).toContain('180');
  c.next(build);
  expect(c.game.works!.equipped).toEqual([{unitId:'army.c19',gearId:'skiff'}]);
  const panel=worksPanel(c.game)!;
  expect(panel.arms.filter(o=>o.unit==='army.c19').map(o=>o.name)).toEqual(['调舰 → 何仪']);
  c.next(panel.arms.find(o=>o.name.startsWith('调舰'))!);
  expect(c.game.works!.equipped).toEqual([{unitId:'army.c20',gearId:'skiff'}]);
  expect(worksPanel(c.game)!.issued[0]?.unit.name).toBe('何仪');
  c.next();c.next();
  expect(c.game.phase).toBe('month');
  // 张角在职「文化」使进阶原研每周 30 而非 25；第二月四周累计 120。
  expect(worksPanel(c.game)!.active).toMatchObject({id:'boat2',progress:120,cost:150});
  expect(worksPanel(c.game)!.study).toEqual([]);
});

test('ECO-013: 山战原研后可配山卒，不能重复占用专兵位',()=>{
  const c=campaign();
  c.lock(choose(c.game,'负粮越岭'));
  for(let i=0;i<4;i++)c.next();
  c.lock();
  const special=choose(c.game,'专兵 · 山卒','army.c6');
  expect(special.hint).toContain('160');
  c.next(special);
  expect(c.game.works!.equipped).toEqual([{unitId:'army.c6',gearId:'hillGuard'}]);
  expect(worksPanel(c.game)!.arms.some(o=>o.unit==='army.c6')).toBeFalse();
});

test('VIEW-001: 城金预留、设施、围城、锁定及席位不可见的驻军不生成军备候选',async()=>{
  const rules=await loadRuleset('.','historical',digest);
  const room=Room.create(chronicle(rules,[seat]).script,rules,digest,0);
  const original=room.briefing(seat);
  const b={...original,view:structuredClone(original.view),units:structuredClone(original.units)};
  const economy=b.view.domains.economy as {works:{nodes:{id:string;unlocked:boolean}[];equipped:{unitId:string;gearId:string}[]};
    charges:{walletId:string;amount:number;status:string}[]};
  economy.works.nodes.find(n=>n.id==='boat1')!.unlocked=true;
  economy.works.equipped.push({unitId:'hidden',gearId:'skiff'});
  const city=b.view.cities.find(c=>c.id==='c19')!;
  const unit=b.units.find(r=>r.unit.cityId===city.id)!;
  const choices=()=>{
    const rows:string[]=[];
    worksOrders(b,o=>{if(o.unit===unit.unit.id)rows.push(o.name);},'W0');
    return rows;
  };
  expect(worksReport(b).works!.equipped).toEqual([]);
  expect(choices()).toEqual(['造船 · 走舸']);
  unit.locked=true;expect(choices()).toEqual([]);unit.locked=false;
  city.trainingSite!.damaged=true;expect(choices()).toEqual([]);city.trainingSite!.damaged=false;
  economy.charges.push({walletId:'city:c19',amount:city.gold-179,status:'reserved'});
  expect(choices()).toEqual([]);
  economy.charges[0]!.amount--;
  expect(choices()).toEqual(['造船 · 走舸']);
  (b.view.domains.war as {sieges:unknown[]}).sieges.push({cityId:city.id,active:true});
  expect(choices()).toEqual([]);
});
