import {expect,test} from 'bun:test';
import type {TroopType} from '../protocol/model.ts';
import {advance,advanceBy,createWorld,project,restore,save,type Session} from '../engine/core/kernel.ts';
import {domainInputs} from '../engine/core/queries.ts';
import type {BattleOutcome} from '../engine/rules/battle.ts';
import {eraArtEffect} from '../engine/rules/era-arts.ts';
import {components} from '../engine/rules/formation.ts';
import {resolveTechnique} from '../engine/rules/tactics.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

const historical=await loadRuleset('.','historical',digest),yellow=await loadRuleset('.','yellow',digest);
const seats=historical.scenario!.factions.filter(f=>f.playable).map(f=>f.id);
const army=(city:string)=>'army.'+city;
function profile(session:Session,unitId:string){
  const {rosters,domains}=session.state;
  const q=domainInputs('tactics',domains,{rosters,catalog:session.rules.gameplay!.tactics},[]);
  const p=q.tacticalProfile!(unitId)!;
  expect(q.tacticalProfile!(unitId)).toBe(p);
  return p;
}

// Historical postings, prepared as equal regular armies. Only the acting
// order varies within a pair; the enemy always attacks (closing if necessary).
function duel(city:string,enemy:string,operation:'attack'|'hold'|'technique',{
  type='spear',distance=1,first='own',morale=60,rules=historical,reject,techniqueId,
}:{type?:TroopType;distance?:1|2;first?:'own'|'enemy'|'tie';morale?:number;rules?:typeof historical;
  reject?:string;techniqueId?:string}={}){
  const {script}=chronicle(rules,seats),g=script.genesis;
  const unitId=army(city),targetUnitId=army(enemy);
  const own=g.units.find(u=>u.id===unitId)!,other=g.units.find(u=>u.id===targetUnitId)!;
  const person=rules.scenario!.cities.find(c=>c.id===city)!.generalId;
  g.borders!.find(b=>[city,enemy].includes(b.fromCityId)&&[city,enemy].includes(b.toCityId))!.distance=distance;
  for(const u of [own,other]){
    u.troopCount=1000;u.morale=u===own?morale:60;
    const r=script.rosters!.find(r=>r.unitId===u.id)!;
    r.troopType=u===own?type:'spear';
    Object.assign(r.cohorts[0]!,{troopCount:1000,training:50,battleCount:0});
    Object.assign(g.initiative!.find(p=>p.unitId===u.id)!,{recon:first===(u===own?'own':'enemy')?1:0,terrainPrep:0,commandPrep:0});
  }
  script.intents.push({kind:'attack',seatId:own.ownerId,weekIndex:0,sequence:0,intentId:'battle',attackerUnitId:unitId,targetUnitId,sustain:true},
    {kind:'act',domain:'tactics',action:'order',seatId:own.ownerId,weekIndex:0,sequence:1,intentId:'own',
      args:{unitId,targetUnitId,operation,...(operation==='technique'?{techniqueId:techniqueId??`era.${person}.native`}:{})}},
    {kind:'act',domain:'tactics',action:'order',seatId:other.ownerId,weekIndex:0,sequence:0,intentId:'other',
      args:{unitId:targetUnitId,targetUnitId:unitId,operation:'attack',...(distance===2?{advance:1}:{})}});
  const session=advanceBy(createWorld(script,rules,digest),12,digest);
  const events=session.commits[0]!.events;
  expect(events.filter(e=>e.kind==='rejected').map(e=>e.data)).toEqual(reject?[{id:'own',seatId:own.ownerId,reason:reject}]:[]);
  const round=events.find(e=>e.kind==='battleRound')!.data as BattleOutcome;
  expect(round.attackerCommandSpent).toBe(operation==='technique'&&!reject?20:undefined);
  return {session,round,p:profile(session,unitId)};
}

test('未经改造的主剧本：蹋顿接任曹操弩军，距离一发乌丸猛射；反序与恢复一致',()=>{
  const unitId=army('c18'),targetUnitId=army('c17'),seatId='f132',weekIndex=0;
  function run(reverse:boolean,fire:boolean){
    const {script}=chronicle(historical,seats);
    script.intents.push({kind:'act',domain:'life',action:'appointGeneral',args:{unitId,personId:'742'},seatId,weekIndex,sequence:0,intentId:'post'},
      {kind:'attack',seatId,weekIndex,sequence:1,intentId:'go',attackerUnitId:unitId,targetUnitId,sustain:true},
      {kind:'act',domain:'tactics',action:'order',seatId,weekIndex,sequence:2,intentId:'fire',
        args:{unitId,targetUnitId,...(fire?{operation:'technique',techniqueId:'era.742.native'}:{operation:'attack'})}});
    if(reverse)script.intents.reverse();
    let s=createWorld(script,historical,digest);
    for(let n=0;n<12;n++)s=advance(s,digest,reverse?'reverse':'forward');
    const events=s.commits[0]!.events;
    expect(events.filter(e=>e.kind==='rejected')).toEqual([]);
    return {s,round:events.find(e=>e.kind==='battleRound')!.data as BattleOutcome};
  }
  const {s,round}=run(false,true);
  expect(round.attackerCommandSpent).toBe(40);
  expect(round.defenderLoss).toBeGreaterThan(run(false,false).round.defenderLoss);
  expect(profile(s,unitId).techniques.at(-1)).toMatchObject({name:'乌丸猛射',phases:[1,2],distance:2});
  expect(run(true,true).s.commits).toEqual(s.commits);
  const restored=restore(JSON.parse(JSON.stringify(save(s,digest))),historical,digest);
  expect(advanceBy(restored,7,digest).commits.at(-1)).toEqual(advanceBy(s,7,digest).commits.at(-1));
});

test('原表保留四个展示分类，不将特技当作战法',()=>{
  const names=new Set(historical.register!.map(p=>p.tactic));
  expect(names.size).toBe(142);
  const groups=Map.groupBy(names,eraArtEffect);
  expect(Object.fromEntries([...groups].map(([k,v])=>[k,v.length]))).toEqual({assault:84,volley:17,guard:26,rally:15});
  expect(['天下无双','天弓','铁壁','士气回复'].map(eraArtEffect)).toEqual(['assault','volley','guard','rally']);
});

test('旧黄巾只有目录战法；无战法指令、无资格和错误 ID 不产生被动效果',()=>{
  const old=duel('c10','c8','attack',{rules:yellow});
  expect(old.p.techniques).toEqual([{id:'drill',slot:1,atom:'damage',distance:1,troopType:'spear',commandCost:20,powerPermille:1200}]);
  expect(duel('c10','c8','attack').round).toEqual(old.round);
  expect(duel('c10','c8','technique',{rules:yellow,techniqueId:'drill'}).round.defenderLoss).toBe(120);
  expect(duel('c10','c8','technique',{rules:yellow,reject:'UNKNOWN_TECHNIQUE'}).round).toEqual(duel('c10','c8','hold',{rules:yellow}).round);
  const unfit={type:'cavalry' as const}; // 张角骑兵 C
  expect(duel('c6','c10','technique',{...unfit,reject:'UNKNOWN_TECHNIQUE'}).round).toEqual(duel('c6','c10','hold',unfit).round);
});

test('强攻：卢植攻击命令提升近战损失；远距拒绝',()=>{
  const art=duel('c10','c8','technique');
  expect(art.p.techniques.at(-1)).toMatchObject({name:'攻击命令',effect:'assault',distance:1,powerPermille:1396});
  expect(duel('c10','c8','attack').round.defenderLoss).toBe(100);
  expect(art.round.defenderLoss).toBe(140);
  duel('c10','c8','technique',{type:'crossbow',distance:2,reject:'OUT_OF_RANGE'});
});

test('齐射：朱俊在接敌前以弩先击，后手按剩余兵力反击；错距、错兵种均拒绝',()=>{
  const bow={type:'crossbow',distance:2} as const;
  const {p,round}=duel('c23','c8','technique',bow);
  expect(p.techniques.at(-1)).toMatchObject({name:'齐射采配',effect:'volley',distance:2,troopType:'crossbow'});
  expect(duel('c23','c8','attack',bow).round).toMatchObject({defenderLoss:120,attackerLoss:88});
  expect(round).toMatchObject({defenderLoss:147,attackerLoss:85});
  duel('c23','c8','technique',{type:'crossbow',reject:'OUT_OF_RANGE'});
  const wrong=duel('c23','c8','technique',{reject:'UNKNOWN_TECHNIQUE'});
  expect(wrong.p.techniques).toHaveLength(1);
  expect(resolveTechnique(p,'era.388.native',components(wrong.round.attacker),2)).toBe('INVALID_APTITUDE');
});

test('固守：皇甫嵩速防采配只减少己方受损；后手不能追溯抵消已结算伤害',()=>{
  const tie={first:'tie'} as const;
  const art=duel('c26','c28','technique',tie);
  expect(art.p.techniques.at(-1)).toMatchObject({name:'速防采配',effect:'guard',powerPermille:0});
  expect(duel('c26','c28','hold',tie).round).toMatchObject({attackerLoss:100,defenderLoss:0});
  expect(art.round).toMatchObject({attackerLoss:67,defenderLoss:0});
  expect(duel('c26','c28','technique',{first:'enemy',reject:'OPENING_REQUIRED'}).round.attackerLoss).toBe(100);
});

test('鼓舞：张角太平要术接触后回士气，不攻击；归档恢复重新生成同一面板',()=>{
  const bow={type:'crossbow'} as const;
  const {session,round,p}=duel('c6','c10','technique',bow);
  expect(p.techniques.at(-1)).toMatchObject({name:'太平要术',effect:'rally',powerPermille:0});
  expect(Object.isFrozen(p.techniques.at(-1))).toBeTrue();
  expect(duel('c6','c10','hold',bow).round.attackerUnit.morale).toBe(55);
  expect(round).toMatchObject({attackerUnit:{morale:70},defenderLoss:0});
  expect(duel('c6','c10','technique',{...bow,morale:98}).round.attackerUnit.morale).toBe(100);
  const restored=restore(JSON.parse(JSON.stringify(save(session,digest))),historical,digest);
  expect(profile(restored,'army.c6')).toEqual(p);
  expect(project(restored,'f609')).toEqual(project(session,'f609'));
  expect(advanceBy(restored,7,digest).commits.at(-1)).toEqual(advanceBy(session,7,digest).commits.at(-1));
});
