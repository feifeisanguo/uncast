import {expect,test} from 'bun:test';
import type {Action,Context} from '../protocol/domain.ts';
import {advanceBy,createWorld,enqueue,project,restore,save,schedule} from '../engine/core/kernel.ts';
import {runModules} from '../engine/core/modules.ts';
import {domainInputs} from '../engine/core/queries.ts';
import {life,type LifeState} from '../engine/rules/life.ts';
import {economy,type EconomyState} from '../engine/rules/economy.ts';
import {ministerTraits,ministerView} from '../engine/rules/era-ministers.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {loadDynasty} from '../simulator/dynasty.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';

const rules=await loadRuleset('.','historical',digest),seatId='f609',unitId='army.c6';
const script=chronicle(rules,[seatId]).script,session=createWorld(script,rules,digest);
const order=(personId:string,office='chancellor',sequence=0):Action=>({seatId,weekIndex:0,intentId:`post.${sequence}`,sequence,
  kind:'act',domain:'life',action:personId?'appointMinister':'dismissMinister',args:personId?{personId,office}:{office}});
function setup(){
  const world=structuredClone(session.state),state=world.domains.life as LifeState,era=state.era!;
  const actor=world.seats.find(s=>s.id===seatId)!;
  const ctx:Context={actor,phase:'W0',world,weekIndex:0,states:{},orders:[],events:[],hungryIds:[],besiegedIds:[],lockedIds:[]};
  const view=()=>ministerView(era,world,actor,state)!;
  return {world,state,era,ctx,actor,view};
}

test('黄巾两职各三人；先亲和后能力，反序与未来寿期无关',()=>{
  const {era,view,world}=setup(),initial=view();
  expect(initial.slots.map(s=>s.candidates.map(c=>c.personId))).toEqual([['425','403','328'],['147','665','10065']]);
  const dong=world.seats.find(a=>a.id==='f738')!;
  expect(ministerView(era,world,dong)!.slots[0]!.candidates[0]!.name).toBe('蔡邕');
  era.pool.find(p=>p.id==='425')!.entry=185;
  expect(view().slots[0]!.candidates.some(c=>c.personId==='425')).toBe(false);
  era.pool.find(p=>p.id==='425')!.entry=184;
  era.pool.reverse();for(const p of era.pool){p.end=184;p.endMonth=1;}
  expect(view()).toEqual(initial);
  expect(JSON.stringify(view())).not.toMatch(/end|entry|birth|factionId/);
});

test('拒绝旧席、他势、停权、错时、越权、错职和伪造字段，零写',()=>{
  const {ctx,state,actor,world}=setup(),i=order('425');
  function reject(c:Context,i:Action){const r=life.apply(state,c,i);expect(r.reject).toBeTruthy();expect(r.state).toBe(state);expect(r.events).toEqual([]);}
  for(const bad of [order('609'),order('764'),order('132'),order('187'),order(''),order('425','other'),{...i,seatId:'f132'},
    {...i,args:{...i.args,factionId:'f132'}}])reject(ctx,bad);
  reject({...ctx,actor:{...actor,characterId:'132'}},i);reject({...ctx,actor:{...actor,factionId:'f132'}},i);
  reject({...ctx,states:{suspended:()=>true}},i);reject({...ctx,states:{worksAccess:()=>false}},i);reject({...ctx,phase:'W5'},i);
  actor.role='general';reject(ctx,i);actor.role='ruler';
  world.controls.find(c=>c.cityId==='c6')!.administrationId='f132';reject(ctx,i);
});

test('已故、同名、待任和军职都排除，不能反向从重臣转领军',()=>{
  const {ctx,state,era,view}=setup(),p=era.pool.find(p=>p.id==='425')!;
  era.pool.push({...p,id:'9999'});era.commanders.push({personId:'9999',unitId:'other'});
  expect(view().slots[0]!.candidates.some(c=>c.name===p.name)).toBe(false);
  expect(life.apply(state,ctx,order('425')).reject).toBeTruthy();era.commanders.pop();era.pool.pop();
  state.appointments.push({characterId:p.id,factionId:'f132',role:'governor',weekIndex:1,cityId:'c24'});
  expect(life.apply(state,ctx,order('425')).reject).toBeTruthy();state.appointments=[];
  era.records.push({year:184,month:2,cause:'病故',personId:p.id,successorId:null});
  expect(life.apply(state,ctx,order('425')).reject).toBeTruthy();
  const general={...order('147','marshal',1),action:'appointGeneral',args:{unitId:'army.c21',personId:'147'}};
  const posted=life.apply(state,ctx,general);
  expect(posted.reject).toBeUndefined();
  expect(life.apply(posted.state,ctx,order('147','marshal')).reject).toBeTruthy();
  const next=life.apply(state,ctx,order('147','marshal')).state;
  expect(next.era!.ministers).toContain('147');
  expect(life.apply(next,ctx,general).reject).toBeTruthy();
});

test('同一人双占被拒，替换只改本岗，卸任仅释放，C1 死亡清岗',()=>{
  const {state,ctx,era}=setup();
  era.pool=era.pool.filter(p=>['609','425','403','328'].includes(p.id));
  const first=life.apply(state,ctx,order('425')).state;
  for(const office of ['chancellor','marshal'])expect(life.apply(first,ctx,order('425',office,1)).reject).toBeTruthy();
  const second=life.apply(first,ctx,order('403','marshal',1)).state;
  const third=life.apply(second,ctx,order('328','chancellor',2)).state;
  expect(third.era!.ministers!.filter(Boolean)).toEqual(['328','403']);
  const fourth=life.apply(third,ctx,order('','chancellor',3)).state;
  expect(fourth.era!.ministers!.filter(Boolean)).toEqual(['403']);
  expect(fourth.era!.commanders).toEqual(era.commanders);
  Object.assign(era.pool.find(p=>p.id==='403')!,{end:184,endMonth:era.startMonth});
  const closed=life.apply(fourth,{...ctx,phase:'C1',weekIndex:3,actor:null},null);
  expect(closed.state.era!.ministers!.filter(Boolean)).toEqual([]);
});

test('真实 W0 扣点、重复反序、批内回滚、本席隔离与存档重放',()=>{
  const a=order('328'),b=order('147','marshal',1);
  const run=(orders:Action[])=>advanceBy(enqueue(session,orders,digest),schedule.indexOf('W6')+1,digest);
  const after=run([b,a,a]),before=project(run([]),seatId),own=project(after,seatId);
  expect(own.remaining).toBe(before.remaining-2);expect(after.commits).toEqual(run([a,b]).commits);
  expect(own.domains.life).toMatchObject({ministers:{slots:[{current:{name:'蔡邕'}},{current:{name:'关羽'}}]}});
  expect(project(after,'f132').domains.life).toMatchObject({ministers:{changes:[],slots:[{current:null},{current:null}]}});
  const batch=run([a,order('328','chancellor',1)].map(i=>({...i,batchId:'both'})));
  expect(project(batch,seatId).remaining).toBe(before.remaining);
  expect(project(restore(JSON.parse(JSON.stringify(save(after,digest))),rules,digest),seatId)).toEqual(own);
});

test('旧预设无重臣、无候选，重臣令零扣点',async()=>{
  const yellow=await loadRuleset('.','yellow',digest),old=createWorld(script,yellow,digest);
  const run=(orders:Action[])=>project(advanceBy(enqueue(old,orders,digest),schedule.indexOf('W6')+1,digest),seatId);
  const invalid=run([order('425')]);expect(invalid.domains.life).not.toHaveProperty('ministers');
  expect(invalid.remaining).toBe(run([]).remaining);
});

test('长局桌面周令、战报、保存恢复和卸任',async()=>{
  const host=await loadDynasty('.','historical'),game=host.start([seatId],false,0);
  const week=game.lock(seatId,game.view(seatId,0).window,[],0);
  const picks=week.choices.filter(c=>c.group==='重臣');expect(picks).toHaveLength(6);
  expect(()=>game.lock(seatId,week.window,picks.slice(0,2).map(({id})=>({id})),0)).toThrow('CONFLICT');
  const next=game.lock(seatId,week.window,[{id:picks[0]!.id}],0);
  expect(next.ministers?.slots[0]?.current?.name).toBe('钟繇');
  expect(next.reports.some(r=>r.category==='重臣'&&r.text.includes('钟繇'))).toBe(true);
  const restored=host.restore(JSON.parse(JSON.stringify(game.save())));
  expect(restored.view(seatId,0)).toEqual(next);
  const release=next.choices.find(c=>c.office==='chancellor'&&!c.nominee)!;
  let published=restored.lock(seatId,next.window,[{id:release.id}],0);
  while(published.phase==='battle')published=restored.lock(seatId,published.window,[],0);
  expect(published.ministers!.slots[0]!.current).toBeNull();
  expect(published.reports.some(r=>r.category==='重臣'&&r.text.includes('钟繇卸任'))).toBe(true);
});

const words={商业重视:'328',和气生财:'425',农业重视:'765',兵站管理:'403',公正无私:'715',合理彻底:'319',神算鬼谋:'380',
  豪胆猛进:'144',慎重坚守:'753',敌中作敌:'42',远征补佐:'35',枪术调练:'147',骑马调练:'620',弓术调练:'587'};
type Word=keyof typeof words;
test('十四词逐一匹配 register，不含别名',()=>{
  expect(new Set(rules.register!.map(p=>p.retainerTrait).filter(Boolean))).toEqual(new Set(Object.keys(words)));
  for(const [word,id] of Object.entries(words))expect(rules.register!.find(p=>String(p.id)===id)?.retainerTrait).toBe(word);
});

// Narrow the free pool to specific register rows; still require a real W0 posting.
function harness(ids:string[],active:boolean){
  const h=setup(),{world,state,era,ctx}=h;
  // Both later arrivals need a ruler who is still in office after 184.
  if(ids.includes('380')||ids.includes('587'))ctx.actor=world.seats.find(a=>a.id==='f267')!;
  era.pool=era.pool.filter(p=>p.id===ctx.actor!.characterId||ids.includes(p.id));
  era.year=Math.max(184,...era.pool.map(p=>p.entry));
  let current=state;
  if(active)for(const [i,id] of ids.entries()){
    const result=life.apply(current,ctx,{...order(id,i?'marshal':'chancellor',i),seatId:ctx.actor!.id});
    expect(result.reject).toBeUndefined();current=result.state;
  }
  world.domains.life=current;
  return {...h,current,city:world.cities.find(c=>c.id==='c6')!,econ:world.domains.economy as EconomyState};
}
function income(ids:string[],active:boolean,peace=true,blocked=false){
  const {city,econ,ctx,world}=harness(ids,active);
  if(peace)world.court.agreements.push({a:seatId,b:'f132',monthIndex:0});
  economy.apply(econ,{...ctx,actor:null,phase:'C2',weekIndex:3,besiegedIds:blocked?['c6']:[],
    states:domainInputs('economy',world.domains,{court:world.court},[])},null);
  const c=world.cities.find(c=>c.id===city.id)!;
  return [c.gold,c.grain,c.citySecurity,c.cityMorale];
}
for(const [word,bonus] of [['商业重视',[16,0,0,0]],['和气生财',[12,0,0,0]],['农业重视',[0,24,0,0]],
  ['兵站管理',[0,16,0,0]],['公正无私',[0,0,2,1]]] as const){
  test(`${word}：C2 实收与空岗反例`,()=>{
    const ids=[words[word]],base=income(ids,false);
    expect(income(ids,true).map((v,i)=>v-base[i]!)).toEqual([...bonus]);
    expect(income(ids,true,true,true)).toEqual(income(ids,false,true,true));
    if(word==='和气生财')expect(income(ids,true,false)).toEqual(income(ids,false,false));
  });
}
test('异词叠加，同词不重复',()=>{
  for(const [ids,n] of [[['328','129'],16],[['328','425'],28]] as [string[],number][]){
    expect(income(ids,true)[0]!-income(ids,false)[0]!).toBe(n);
    expect(ministerTraits(harness(ids,true).current.era!).get(seatId)?.size).toBe(n===16?1:2);
  }
});
for(const word of ['合理彻底','神算鬼谋'] as const)test(`${word}：W5 训练实付与进阶原研`,()=>{
  function run(active:boolean){
    const {ctx,econ,world}=harness([words[word]],active);
    const node=(id:string)=>econ.tech.find(t=>t.factionId===ctx.actor!.factionId&&t.nodeId===id)!;
    node('boat1').unlockedWeek=1;node('boat1').progress=100;node('boat2').method='original';
    const result=economy.apply(econ,{...ctx,phase:'W5',actor:null,weekIndex:3,lockedIds:[unitId],
      events:[{kind:'trained',ledger:'material',data:{unitId,paid:101}}],states:domainInputs('economy',world.domains,{},[])},null);
    return [result.delta?.gold??0,node('boat2').progress];
  }
  const base=run(false);expect(run(true).map((v,i)=>v-base[i]!)).toEqual(word==='合理彻底'?[5,0]:[0,3]);
});
function field(word:Word,active:boolean,hit:boolean,extra?:string){
  const {world,ctx}=harness([words[word],...extra?[extra]:[]],active);
  const unitId='army.'+ctx.actor!.cityId;
  const u=world.units.find(u=>u.id===unitId)!,own=world.rosters.find(r=>r.unitId===unitId)!;
  const attack=word==='慎重坚守'?!hit:word==='豪胆猛进'?hit:true;
  if(word==='远征补佐'&&hit)u.cityId='c7';
  if(word==='敌中作敌'&&hit)u.troopCount=own.cohorts[0]!.troopCount=3000;
  own.troopType=!hit?'halberd':word==='骑马调练'?'cavalry':word==='弓术调练'?'crossbow':'spear';
  const enemy='army.c10',lock={battleId:'field',attackerUnitId:attack?unitId:enemy,targetUnitId:attack?enemy:unitId,order:'simultaneous'};
  runModules(world,{phase:'W4',weekIndex:0,digest,orders:[],events:[],lockedIds:[unitId,enemy],besiegedIds:[],hungryIds:[],
    states:{catalog:rules.gameplay!.tactics,rosters:world.rosters,attacks:[lock],sideWave:1}}, {food:0,gold:0,people:0},'auto',id=>id==='tactics');
  type Side={aptitude:Record<string,string>};
  const plans=(world.domains.tactics as {plans:{tactical:{attacker:Side;defender:Side}}[]}).plans;
  return plans[0]!.tactical[attack?'attacker':'defender'].aptitude[own.troopType]??'B';
}
for(const word of ['豪胆猛进','慎重坚守','敌中作敌','远征补佐','枪术调练','骑马调练','弓术调练'] as const){
  test(`${word}：W4 锁定战斗适性正反对照`,()=>{
    expect(field(word,false,true)).toBe('B');expect(field(word,true,false)).toBe('B');expect(field(word,true,true)).toBe('A');
    if(word==='豪胆猛进')expect(field(word,true,true,'147')).toBe('S');
  });
}
