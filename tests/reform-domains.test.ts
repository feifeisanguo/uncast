import {expect,test} from 'bun:test';
import type {Action,Params} from '../protocol/domain.ts';
import type {Script} from '../protocol/model.ts';
import {advanceBy,createWorld,enqueueC5,project,restore,save,type Session} from '../engine/core/kernel.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';

const standard=await loadRuleset('.','standard',digest),reform=await loadRuleset('.','reform',digest);
const season:Script=await Bun.file('scenarios/season.json').json();
function script(domain:string,...intents:Script['intents']):Script {
  return {...structuredClone(season),domains:[domain],intents};
}
function act(domain:string,action:string,args:Params,sequence=0,weekIndex=0):Action {
  return {kind:'act',seatId:'commander',domain,action,args,sequence,weekIndex,intentId:`${action}.${sequence}`};
}
const log=(s:Session,kind:string)=>s.commits.flatMap(c=>c.events).filter(e=>e.kind===kind).map(e=>e.data);

test('LIFE-002/003/009: the selected deck controls the offer, lock, C6 effect and replay',()=>{
  const data=script('life',{kind:'attack',seatId:'commander',intentId:'sortie',sequence:0,weekIndex:0,
    attackerUnitId:'garrison',targetUnitId:'raiders'});
  const offerId='path.0.actor.commander';
  for(const [rules,cardId,other,idle] of [[standard,'a','z',['a','b','c']],[reform,'z','a',['b','c','d']]] as const){
    const head=advanceBy(createWorld(data,rules,digest),111,digest);
    const answer=(id:string)=>act('life','choose',{offerId,cardId:id,optionId:'advance'},1,11);
    const invalid=advanceBy(enqueueC5(head,[answer(other)],digest),6,digest);
    expect(log(invalid,'rejected')).toMatchObject([{id:'choose.1',reason:'invalidChoice'}]);
    expect(project(invalid,'commander').domains.life).toMatchObject({ranks:{martial:0,virtue:1}});
    const lock=answer(cardId),pending=advanceBy(enqueueC5(head,[lock,lock],digest),5,digest);
    expect(pending.state).toBe(head.state);
    const archive=save(pending,digest),end=advanceBy(pending,1,digest);
    expect(advanceBy(restore(archive,rules,digest),1,digest).commits).toEqual(end.commits);
    expect(()=>restore(archive,rules===standard?reform:standard,digest)).toThrow('RULESET_MISMATCH');
    const own=(kind:string)=>log(end,kind).filter(e=>(e as {offerId:string}).offerId===offerId);
    expect(own('pathsOffered')).toMatchObject([{cardIds:[cardId,'b','c']}]);
    expect(own('pathLocked')).toMatchObject([{cardId,timeout:false}]);
    expect(own('pathChosen')).toMatchObject([{cardId,pathRank:1}]);
    expect(project(end,'commander').domains.life).toMatchObject({ranks:{martial:1},offers:[{offerId,choice:{cardId}}]});
    expect(project(end,'observer').domains.life).toMatchObject({offers:[{cards:idle.map(id=>({id}))}]});
  }
});

test('ROLE-012: reform restricts trial entry only; rejection cannot activate council or consume a reserve',()=>{
  const trial=(regime:string)=>act('politics','enableTrial',{regime,reserveGrant:3});
  const command=act('politics','command',{orderId:'move',unitId:'garrison',targetSeatId:'scribe'},1);
  for(const [rules,regime,reason] of [[standard,'monarchy',null],[reform,'monarchy','regimeDisabled'],
    [reform,'military','regimeDisabled'],[reform,'council','approvalMissing']] as const){
    const data=script('politics',trial(regime),command);
    const s=advanceBy(createWorld(data,rules,digest),12,digest);
    expect(log(s,'rejected')).toMatchObject(reason?[{reason}]:[]);
    const disabled=reason==='regimeDisabled';
    expect(s.state.domains.politics).toMatchObject({pools:[{regime:disabled?null:regime,tacticalReserve:disabled?2:3},{}]});
    expect(log(s,'orderIssued')).toHaveLength(reason==='approvalMissing'?0:1);
    expect(restore(save(s,digest),rules,digest).commits).toEqual(s.commits);
  }
});

test('WAR-005: rejected methods and durations spend no WAL and leave no front or battle',()=>{
  const siege=(args:Params)=>act('war','siege',{unitId:'garrison',cityId:'E',...args});
  const run=(rules:typeof standard,order?:Action)=>{
    const data=script('war',...(order?[order]:[]));
    data.genesis.cities.find(c=>c.id==='E')!.cityDefense=5;
    return advanceBy(createWorld(data,rules,digest),12,digest);
  };
  const idle=run(reform);
  for(const args of [{method:'fire',initialEffect:'igniteStores'},{method:'tunnel',tunnelWeeks:2},{method:'tunnel',tunnelWeeks:4}]){
    const order=siege(args),allowed=run(standard,order),blocked=run(reform,order);
    expect(log(allowed,'rejected')).toEqual([]);
    expect(log(allowed,args.method==='fire'?'assaultPrepared':'tunnelAdvanced')).toHaveLength(1);
    expect(project(allowed,'commander').remaining).toBe(2);
    expect(log(blocked,'rejected')).toMatchObject([{id:'siege.0',reason:args.method==='fire'?'methodDisabled':'tunnelWeeksDisabled'}]);
    expect(project(blocked,'commander').remaining).toBe(3);
    expect(blocked.state.domains.war).toEqual(idle.state.domains.war);
    expect(blocked.state.units).toEqual(idle.state.units);
    expect(log(blocked,'assaultPrepared')).toEqual([]);expect(log(blocked,'contactRequested')).toEqual([]);
  }
  const order=siege({method:'tunnel',tunnelWeeks:3}),start=run(reform,order);
  const middle=advanceBy(start,7,digest),end=advanceBy(middle,7,digest);
  expect(log(middle,'tunnelAdvanced')).toHaveLength(2);expect(log(middle,'assaultPrepared')).toEqual([]);
  expect(log(end,'assaultPrepared')).toMatchObject([{method:'tunnel',weeks:3,initialEffect:'breach'}]);
  expect(log(end,'contactRequested')).toHaveLength(1);
  expect(log(middle,'battleRound')).toEqual([]);
  expect(log(end,'battleRound')).toMatchObject([{attackerLoss:9,defenderLoss:12}]);
  expect(end.state.units).toEqual(advanceBy(run(standard,order),14,digest).state.units);
  expect(advanceBy(restore(save(middle,digest),reform,digest),7,digest).commits).toEqual(end.commits);
});
