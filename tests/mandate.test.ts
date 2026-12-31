import {expect,spyOn,test} from 'bun:test';
import * as kernel from '../engine/core/kernel.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {openMandate,type MandateResult} from '../simulator/mandate.ts';

const rules=await loadRuleset('.','standard',digest);

// ROLE-003/004/009: a general with no secondary skill bonus opens with two actions.
// Only obey grants the remote unit. No combat or siege reduces its initial strength.
const outcomes:MandateResult[]=[
  {choice:'obey',remaining:1,troops:100},
  {choice:'petition',remaining:1,troops:null},
  {choice:'refuse',remaining:1,troops:null},
];
for(const expected of outcomes)test(`mandate: ${expected.choice} publishes only the officer's three fields`,()=>{
  const result=openMandate(rules).answer(expected.choice);
  expect(result).toStrictEqual(expected);
  expect(Object.keys(result).sort()).toEqual(['choice','remaining','troops']);
});

test('mandate: every W0 answer starts from the same published, unanswered first W6',()=>{
  const enqueue=spyOn(kernel,'enqueue');
  try{
    const game=openMandate(rules);
    const results=outcomes.map(({choice})=>game.answer(choice));
    expect(results).toEqual(outcomes);
    results[0]!.troops=0;
    expect(game.answer('obey')).toEqual(outcomes[0]!);
    expect(enqueue).toHaveBeenCalledTimes(4);
    const first=enqueue.mock.calls[0]![0];
    expect(first.candidate).toBeNull();
    expect(first.commits).toHaveLength(1);
    expect(kernel.project(first,'liuPi')).toMatchObject({weekIndex:1,remaining:2,cities:[],units:[],domains:{politics:{
      commands:[{characterId:'958',unitId:'garrison',status:'pending',responseId:null}],scope:[],letters:[],
    }}});
    for(const [world,orders] of enqueue.mock.calls){
      expect(world).toBe(first);
      expect(orders).toMatchObject([{kind:'act',domain:'politics',action:'answer',seatId:'liuPi',weekIndex:1}]);
    }
  }finally{enqueue.mockRestore();}
});

test('ROLE-009/012: week two opens review or records refusal, but does not settle the month',()=>{
  const game=openMandate(rules);
  const advance=spyOn(kernel,'advanceBy');
  try{
    for(const {choice} of outcomes){
      game.answer(choice);
      const result=advance.mock.results.at(-1)!;
      if(result.type!=='return')throw Error('NO_SETTLEMENT');
      const world=result.value;
      expect(world.candidate).toBeNull();
      expect(world.commits).toHaveLength(2);
      const events=world.commits[1]!.events;
      expect(events.filter(e=>e.kind==='orderAnswered')).toMatchObject([
        {phase:'W0',data:{seatId:'liuPi',status:choice}},
      ]);
      expect(events.filter(e=>e.kind==='loyaltyAdjustment').map(e=>e.data)).toEqual(choice==='refuse'?
        [{characterId:'958',orderId:'takeCommand',delta:-5}]:[]);
      expect(kernel.project(world,'liuPi')).toMatchObject({weekIndex:2,cities:[],domains:{politics:{
        politicalMerit:0,governmentClarity:70,motions:choice==='petition'?[{topic:'petition',passed:null}]:[],
      }}});
    }
  }finally{advance.mockRestore();}
});

test('mandate: a disabled trial and an unrecognized answer fail closed',()=>{
  expect(()=>openMandate({...rules,gameplay:{...rules.gameplay,regimes:{enabled:['council']}}})).toThrow('MANDATE_TRIAL_UNAVAILABLE');
  const game=openMandate(rules);
  expect(()=>game.answer('pending' as MandateResult['choice'])).toThrow('INVALID_MANDATE_CHOICE');
  expect(game.answer('refuse')).toEqual(outcomes[2]!);
});

test('mandate: reject missing commands, premature authority and inconsistent W6 views',()=>{
  const project=kernel.project;
  const hook=spyOn(kernel,'project');
  try{
    for(const fault of ['command','city','unit','budget']){
      hook.mockImplementation((world,id)=>{
        const view=project(world,id);
        if(id!=='liuPi')return view;
        switch(fault){
          case 'command':return {...view,domains:{politics:{scope:[],letters:[],commands:[]}}};
          case 'city':return {...view,cities:project(world,'zhangJiao').cities};
          case 'unit':return {...view,units:project(world,'zhangJiao').units};
          default:return {...view,remaining:view.remaining+1};
        }
      });
      expect(()=>openMandate(rules)).toThrow();
    }
    hook.mockImplementation(project);
    const game=openMandate(rules);
    hook.mockImplementation((world,id)=>({...project(world,id),units:[]}));
    expect(()=>game.answer('obey')).toThrow('INVALID_MANDATE_UNITS');
    hook.mockImplementation(project);
    expect(game.answer('petition')).toEqual(outcomes[1]!);
  }finally{hook.mockRestore();}
});

test('mandate: command status alone cannot replace the officer’s W6 receipt',()=>{
  const game=openMandate(rules),events=kernel.projectEvents;
  const hook=spyOn(kernel,'projectEvents').mockImplementation((world,id,after)=>
    events(world,id,after).filter(row=>(row as {kind:string}).kind!=='accepted'));
  try{expect(()=>game.answer('refuse')).toThrow();}
  finally{hook.mockRestore();}
});
