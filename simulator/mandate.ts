import {advanceBy,createWorld,enqueue,project,projectEvents,type Session} from '../engine/core/kernel.ts';
import type {Script} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {digest} from './cli.ts';

export type MandateResult={choice:'obey'|'petition'|'refuse';remaining:number;troops:number|null};

const ruler='zhangJiao',officer='liuPi',factionId='yellowTurban';
const unitId='garrison',orderId='takeCommand',responseId='reply';
// 184.02 is the story date, not an offset into the kernel's relative calendar.
// Only the two character IDs and politics scores come from the roster; the rest is a teaching fixture.
const cities=['julu','ye'].map(id=>({id,ownerId:factionId,capitalId:'julu',agriculture:50,commerce:50,
  grain:100,gold:100,cityMorale:80,citySecurity:80,alienation:0,shortage:false}));
const script:Script={
  domains:['politics'],facts:[],
  genesis:{worldId:'mandate-184.02',worldSeed:'mandate',randomProfile:'zero',cities,
    seats:[{id:ruler,characterId:'609',politics:80,role:'ruler',cityId:'julu',factionId,weeklyActionLimit:8},
      {id:officer,characterId:'958',politics:34,role:'general',cityId:'ye',factionId,weeklyActionLimit:2}],
    roads:[{id:'julu-ye',from:'julu',to:'ye',cost:2,penalty:0,open:true}],
    units:[{id:unitId,ownerId:factionId,cityId:'julu',rationLineId:unitId,troopCount:100,morale:70,routed:0,deserted:0}]},
  rosters:[{unitId,troopType:'spear',dead:0,cohorts:[{id:'guard',status:'active',troopCount:100,training:50,battleCount:0}]}],
  intents:[
    {kind:'act',domain:'politics',action:'enableTrial',intentId:'trial',seatId:ruler,weekIndex:0,sequence:0,
      args:{regime:'monarchy',reserveGrant:2,governmentClarity:70}},
    {kind:'act',domain:'politics',action:'command',intentId:'issue',seatId:ruler,weekIndex:0,sequence:1,
      args:{targetSeatId:officer,orderId,unitId}},
  ],
};

function record(value:unknown):value is Record<string,unknown> {
  return value!==null&&typeof value==='object'&&!Array.isArray(value);
}

function readWeek(world:Session,status:'pending'|MandateResult['choice'],after:number){
  const answered=status!=='pending',week=answered?1:0;
  const {seatId,weekIndex,cities,units,domains,remaining}=project(world,officer);
  const p=domains.politics;
  if(world.candidate||weekIndex!==week+1||seatId!==officer||cities.length||!record(p)||
    !Array.isArray(p.scope)||p.scope.length||!Array.isArray(p.letters)||p.letters.length)throw Error('INVALID_MANDATE_VIEW');
  const command:unknown=Array.isArray(p.commands)&&p.commands.length===1?p.commands[0]:null;
  if(!record(command)||command.seatId!==officer||command.characterId!=='958'||command.factionId!==factionId||
    command.orderId!==orderId||command.unitId!==unitId||command.status!==status||command.responseId!==(answered?responseId:null))
    throw Error('INVALID_MANDATE_COMMAND');

  // This quiet two-week scenario grants no city reports, even after accepting command.
  const events=projectEvents(world,officer,after);
  let opened=false,accepted=false;
  for(const [index,row] of events.entries()){
    if(!record(row)||row.seatId!==officer||row.phase!=='W6'||row.weekIndex!==week||row.seq!==after+index+1||!record(row.data))
      throw Error('INVALID_MANDATE_EVENT');
    if(row.kind==='weekBudgetOpened'&&!opened&&row.data.weeklyActionLimit===p.weeklyActionLimit&&row.data.weeklyActionsLeft===p.weeklyActionLimit)
      opened=true;
    else if(row.kind==='accepted'&&answered&&!accepted&&row.data.id===responseId&&row.data.remaining===remaining)
      accepted=true;
    else throw Error('UNEXPECTED_MANDATE_EVENT');
  }
  if(!opened||accepted!==answered||!Number.isSafeInteger(remaining)||remaining<0||p.weeklyActionsLeft!==remaining||
    p.weeklyActionLimit!==remaining+(answered?1:0))throw Error('INVALID_MANDATE_BUDGET');

  const [unit]=units;
  if(status==='obey'){
    if(units.length!==1||!unit||unit.id!==unitId||unit.cityId!=='julu'||unit.ownerId!==factionId||
      !Number.isSafeInteger(unit.troopCount)||unit.troopCount<=0)throw Error('INVALID_MANDATE_UNITS');
  }else if(units.length)throw Error('INVALID_MANDATE_UNITS');
  return {remaining,troops:unit?.troopCount??null,cursor:after+events.length};
}

export function openMandate(rules:CompiledRuleset){
  const pending=advanceBy(createWorld(script,rules,digest),12,digest);
  // A rejected trial can still leave a valid command but would disable refusal.
  if(!projectEvents(pending,ruler).some(row=>record(row)&&row.kind==='accepted'&&record(row.data)&&row.data.id==='trial'))
    throw Error('MANDATE_TRIAL_UNAVAILABLE');
  const {cursor}=readWeek(pending,'pending',0);
  return {
    answer(choice:MandateResult['choice']):MandateResult {
      if(choice!=='obey'&&choice!=='petition'&&choice!=='refuse')throw Error('INVALID_MANDATE_CHOICE');
      const queued=enqueue(pending,[{kind:'act',domain:'politics',action:'answer',intentId:responseId,seatId:officer,
        weekIndex:1,sequence:0,args:{orderId,response:choice}}],digest);
      const {remaining,troops}=readWeek(advanceBy(queued,7,digest),choice,cursor);
      return {choice,remaining,troops};
    },
  };
}
