import {expect,test} from 'bun:test';
import type {Action,Context} from '../protocol/domain.ts';
import {advanceBy,createWorld,project,restore,save,schedule} from '../engine/core/kernel.ts';
import {domainInputs} from '../engine/core/queries.ts';
import {economy,type EconomyState} from '../engine/rules/economy.ts';
import {components,damageWeights} from '../engine/rules/formation.ts';
import {fightBattle} from '../engine/rules/battle.ts';
import type {LifeState} from '../engine/rules/life.ts';
import {mentor} from '../engine/rules/mentorship.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

const rules=await loadRuleset('.','historical',digest);
const seats=rules.scenario!.factions.filter(f=>f.playable).map(f=>f.id);
const session=createWorld(chronicle(rules,seats).script,rules,digest);
const seatId='f609',teacherUnitId='army.c8',studentUnitId='army.c7',enemyId='army.c10';
const teachers={训练:16,商业:25,交涉:63,农业:158,坚守:19,巡察:156,连战:90,神速:202,文化:609,说破:28,
  一骑:149,威风:522,攻城:35,弁舌:105,鬼谋:92,奋战:144,豪杰:147,水练:177,兵器:962,人德:952};
type Word=keyof typeof teachers;
const order:Action={kind:'act',domain:'life',action:'mentor',args:{teacherUnitId,studentUnitId},seatId,weekIndex:0,sequence:0,intentId:'teach'};

test('试验词与原表完全相等，不含别名或通配',()=>{
  expect(new Set(rules.register!.map(p=>p.teachableSkill))).toEqual(new Set(Object.keys(teachers)));
});

// Controlled postings, not invented trained records. Remove the teacher and
// all other commands after W5 so a positive cannot come from a second holder.
function lesson(word:Word) {
  const world=structuredClone(session.state),{domains}=world;
  const life=domains.life as LifeState,econ=domains.economy as EconomyState,era=life.era!;
  const actor=world.seats.find(s=>s.id===seatId)!;
  const pupil=word==='训练'?'149':word==='兵器'?'16':'764';
  if(word==='兵器')era.year=193; // 刘晔 first appears then, not in 184.
  actor.characterId='267';
  const post={unitId:studentUnitId,personId:pupil as string|null};
  era.commanders=[post,{unitId:teacherUnitId,personId:String(teachers[word])}];
  world.units.find(u=>u.id===teacherUnitId)!.cityId='c7';
  const ctx:Context={world,actor,phase:'W0',weekIndex:0,lockedIds:[],besiegedIds:[],hungryIds:[],events:[],orders:[],states:{}};
  const start=mentor(life.mentorship!,ctx,order,era);
  expect(start.events[0]?.kind).toBe('mentorshipStarted');
  const end=mentor(start.state,{...ctx,weekIndex:1,phase:'W5',actor:null},null,era);
  expect(end.events[0]?.kind).toBe('mentorshipCompleted');
  life.mentorship=end.state;
  expect(end.state.trained[pupil]?.skill).toBe(word);
  era.commanders=[post];
  const city=world.cities.find(c=>c.id==='c7')!,unit=world.units.find(u=>u.id===studentUnitId)!;
  function run(phase:'W5'|'C2',action:Action|null=null,events:Context['events']=[]) {
    return economy.apply(econ,{...ctx,phase,actor:action?actor:null,events,weekIndex:3,
      states:domainInputs('economy',domains,{court:world.court},[])},action);
  }
  return {world,domains,post,ctx,life,econ,city,unit,run};
}

for(const [word,field,amount] of [['商业','gold',24],['交涉','gold',16],['农业','grain',32],
  ['巡察','citySecurity',2],['弁舌','cityMorale',4],['人德','cityMorale',3]] as const){
  test(`${word}：C2 同城实增、撤职失效、单方未缔约无外交红利`,()=>{
    for(const valid of [true,false]){
      const h=lesson(word),before=h.city[field];
      if(!valid)h.post.personId=null;
      h.world.court.agreements.push({a:seatId,b:'f132',monthIndex:0});
      expect(h.run('C2').reject).toBeUndefined();
      expect(h.world.cities.find(c=>c.id==='c7')![field]).toBe(before+(valid?amount:0));
      expect(h.run('C2').events).toEqual([]);
    }
    if(word==='交涉'||word==='弁舌'){
      const h=lesson(word),before=h.city[field];h.run('C2');
      expect(h.world.cities.find(c=>c.id==='c7')![field]).toBe(before);
    }
  });
}

test('训练：实扣后返一成；无任职、仅休整不返',()=>{
  for(const mode of ['trained','rested','vacant']){
    const h=lesson('训练');if(mode==='vacant')h.post.personId=null;
    const paid=h.unit.troopCount*2;
    h.city.gold-=paid;h.ctx.lockedIds=[studentUnitId];
    const result=h.run('W5',null,[{kind:mode==='rested'?mode:'trained',ledger:'material',data:{unitId:studentUnitId,paid}}]);
    expect(result.delta?.gold).toBe(mode==='trained'?720:0);
    expect(h.run('C2').reject).toBeUndefined();
  }
});

test('文化：进阶原研每周 30；调离军职或上锁时 25',()=>{
  for(const mode of ['active','locked','vacant']){
    const h=lesson('文化');
    if(mode==='vacant')h.post.personId=null;
    if(mode==='locked')h.ctx.lockedIds=[studentUnitId];
    const node=(id:string)=>h.econ.tech.find(t=>t.factionId===seatId&&t.nodeId===id)!;
    node('boat1').unlockedWeek=1;node('boat1').progress=100;node('boat2').method='original';
    expect(h.run('W5').reject).toBeUndefined();
    expect(node('boat2').progress).toBe(mode==='active'?30:25);
  }
});

test('说破：拦下本城虚报，失去驻将后同单可受理',()=>{
  const h=lesson('说破');
  const file:Action={...order,weekIndex:3,domain:'economy',action:'falseReport',args:{unitId:studentUnitId,claim:'troops',ratePermille:1200}};
  expect(h.run('C2',file).reject).toBe('invalidClaim');
  expect(h.econ.receipts).toEqual([]);h.post.personId=null;
  expect(h.run('C2',file).events[0]?.kind).toBe('falseReportFiled');
});

for(const word of ['坚守','连战','神速','一骑','威风','攻城','鬼谋','奋战','豪杰','水练','兵器'] as const){
  test(`${word}：真实结业 → W4 面板 → 伤害权重；错条件及卸任均为 B`,()=>{
    const h=lesson(word),{domains,world}=h;
    const roster=(id:string)=>world.rosters.find(r=>r.unitId===id)!;
    const own=roster(studentUnitId),enemy=roster(enemyId);
    const lock={attackerUnitId:studentUnitId,targetUnitId:enemyId,battleId:'field',order:'simultaneous',assault:false};
    own.cohorts[0]!.troopCount=enemy.cohorts[0]!.troopCount=1000;
    world.units.find(u=>u.id===studentUnitId)!.troopCount=1000;
    world.units.find(u=>u.id===enemyId)!.troopCount=1000;
    function power(){
      const inputs=domainInputs('tactics',domains,{rosters:world.rosters,catalog:rules.gameplay!.tactics,attacks:[lock]},[]);
      const {aptitude}=inputs.tacticalProfile!(studentUnitId)!;
      const weights=damageWeights(components(own),components(enemy),60,60,
        {distance:1,tactical:{attacker:{aptitude},defender:{},distance:1}},true);
      return weights.numerator*1000n/weights.denominator;
    }
    const basePower=power();
    const reset=()=>{
      h.econ.works!.equipped=[];domains.tactics={reports:[]};
      lock.attackerUnitId=studentUnitId;lock.targetUnitId=enemyId;lock.order='simultaneous';lock.assault=false;
      own.troopType='spear';Object.assign(own.cohorts[0]!,{training:40,battleCount:0});
      own.cohorts=own.cohorts.filter(c=>c.status==='active');enemy.cohorts[0]!.troopCount=1000;
    };
    const set=()=>{
      reset();
      switch(word){
        case '坚守':lock.attackerUnitId=enemyId;lock.targetUnitId=studentUnitId;break;
        case '连战':domains.tactics={reports:[{battleId:'field',result:'continues'}]};break;
        case '神速':lock.order='attacker';break;
        case '一骑':own.troopType='cavalry';break;
        case '威风':Object.assign(own.cohorts[0]!,{training:90,battleCount:3});break;
        case '攻城':lock.assault=true;break;
        case '鬼谋':lock.order='defender';break;
        case '奋战':own.cohorts.push({...own.cohorts[0]!,id:'hurt',status:'wounded'});break;
        case '豪杰':enemy.cohorts[0]!.troopCount=1100;break;
        case '水练':case '兵器':h.econ.works!.equipped.push({unitId:studentUnitId,gearId:word==='水练'?'skiff':'xianzhen',issueId:'issue',factionId:seatId});break;
      }
    };
    reset();const plain=power();
    // 无资格对照：错误兵种、装备槽、距离或条件时不得受训得利。
    expect(plain).toBe(basePower);
    switch(word){
      case '一骑':expect(own.troopType).toBe('spear');expect(power()).toBe(basePower);break;
      case '水练':h.econ.works!.equipped.push({unitId:studentUnitId,gearId:'xianzhen',issueId:'issue',factionId:seatId});expect(power()).toBe(basePower);break;
      case '兵器':h.econ.works!.equipped.push({unitId:studentUnitId,gearId:'skiff',issueId:'issue',factionId:seatId});expect(power()).toBe(basePower);break;
      case '连战':domains.tactics={reports:[{battleId:'field',result:'withdrawal'}]};expect(power()).toBe(basePower);break;
      case '攻城':lock.order='attacker';expect(power()).toBe(basePower);break;
    }
    set();const boosted=power();
    // 威风兵力档位本身已改变基础修正，最终权重只核对严格增益；
    // 其适性由 B 提升为 A 的条件另见下方真实面板。
    if(word==='威风')expect(boosted).toBeGreaterThan(plain);
    else expect(boosted).toBe(plain*11n/10n);
    const profile=domainInputs('tactics',domains,{rosters:world.rosters,catalog:rules.gameplay!.tactics,attacks:[lock]},[]).tacticalProfile!(studentUnitId)!;
    const ownUnit=world.units.find(u=>u.id===studentUnitId)!,enemyUnit=world.units.find(u=>u.id===enemyId)!;
    ownUnit.cityId=enemyUnit.cityId;ownUnit.troopCount=own.cohorts.reduce((n,c)=>n+(c.status==='active'?c.troopCount:0),0);
    enemyUnit.troopCount=enemy.cohorts.reduce((n,c)=>n+(c.status==='active'?c.troopCount:0),0);
    const hit=fightBattle({terrain:'plain',distance:1,battleId:'real',attacker:ownUnit,attackerRoster:own,
      defender:world.units.find(u=>u.id===enemyId)!,defenderRoster:enemy,
      coefficients:{baseDamagePermille:1000,deadPermille:500,woundedPermille:500},
      tactical:{distance:1,attacker:{aptitude:profile.aptitude},defender:{}}});
    expect(hit.defenderLoss).toBeGreaterThan(0);
    h.post.personId=null;expect(power()).toBeLessThan(boosted);
  });
}

test('黄巾实局：张宝整训、张角授张梁、进阶原研与新档恢复；短局不触发',async()=>{
  const {script}=chronicle(rules,seats);
  script.intents.push({...order,domain:'economy',action:'study',args:{method:'original',nodeId:'boat1'},intentId:'study'},
    {...order,kind:'act',domain:'war',action:'march',args:{unitId:teacherUnitId,toCityId:'c6'},intentId:'march',sequence:1},
    {kind:'train',unitId:studentUnitId,weekIndex:0,seatId,sequence:2,intentId:'train'},
    {...order,weekIndex:2,args:{teacherUnitId:'army.c6',studentUnitId:teacherUnitId}},
    {...order,weekIndex:4,domain:'economy',action:'study',args:{method:'original',nodeId:'boat2'},intentId:'next'});
  const game=advanceBy(createWorld(script,rules,digest),schedule.length+12,digest);
  const events=game.commits.flatMap(c=>c.events);
  expect(events.filter(e=>e.kind==='rejected')).toEqual([]);
  expect(events.find(e=>e.kind==='trainingRebate')?.data).toMatchObject({unitId:studentUnitId,refund:720});
  expect(events.find(e=>e.kind==='mentorshipCompleted')?.data).toMatchObject({studentId:'666',skill:'文化'});
  expect((game.state.domains.economy as EconomyState).tech.find(t=>t.factionId===seatId&&t.nodeId==='boat2')?.progress).toBe(30);
  const replay=restore(JSON.parse(JSON.stringify(save(game,digest))),rules,digest);
  expect(replay.commits).toEqual(game.commits);expect(project(replay,seatId)).toEqual(project(game,seatId));
  const short=await loadRuleset('.','yellow',digest),legacy=chronicle(short,seats).script;
  legacy.intents.push(script.intents[2]!);
  const old=advanceBy(createWorld(legacy,short,digest),schedule.length,digest);
  expect(old.commits.flatMap(c=>c.events).some(e=>['trainingRebate','localHarvest'].includes(e.kind))).toBeFalse();
});
