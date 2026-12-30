import {beforeAll,expect,test} from 'bun:test';
import type {Script} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {parseGenesis,parseScript} from '../protocol/validate.ts';
import {advance,createWorld,project,restore,save,type Session} from '../engine/core/kernel.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';

let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});

// M4(0) can send the order from A to T. The officer at S cannot start until
// W5(2) opens SX. S-X-T is the only route, and only X belongs to the grantor.
function passage(end:number,revocation?:number):Script {
  const clause={treatyId:'road',revision:1,clauseId:'borrow'};
  const script:Script={domains:['politics','treaties'],genesis:{worldId:'passage',worldSeed:'g05',randomProfile:'zero',
    cities:['A','S','X','T'].map(id=>({id,ownerId:id==='X'?'host':'home',capitalId:id==='X'?'X':'A',
      agriculture:0,commerce:0,grain:100,gold:100,cityMorale:90,citySecurity:90,alienation:0,shortage:false})),
    units:[],roads:['AT','SX','XT'].map(id=>({id,from:id[0]!,to:id[1]!,open:id!=='SX',cost:1,penalty:0})),
    seats:[{id:'lord',factionId:'home',role:'ruler',cityId:'A',weeklyActionLimit:1},
      {id:'officer',factionId:'home',role:'general',cityId:'S',weeklyActionLimit:1},
      {id:'hostLord',factionId:'host',role:'ruler',cityId:'X',weeklyActionLimit:1}]},
    facts:[{kind:'road',roadId:'SX',open:true,weekIndex:2}],intents:[
      {kind:'act',domain:'politics',action:'appoint',args:{cityId:'T',targetSeatId:'officer'},seatId:'lord',intentId:'appoint',sequence:2,weekIndex:0},
    ]};
  for(const [seatId,counterpartyId] of [['lord','host'],['hostLord','home']] as const){
    const common={kind:'act',domain:'treaties',seatId,weekIndex:0} as const;
    script.intents.push({...common,intentId:'draft',sequence:0,action:'draftTreaty',args:{...clause,counterpartyId,
      obligorId:'host',actionType:'passage',startWeekIndex:0,endWeekIndex:end,exit:revocation?'notice':'expiry',
      penalty:0,disclosure:'secret',proofRef:'paper'}},
      {...common,intentId:'sign',sequence:1,action:'signTreaty',args:{...clause,counterpartyId}});
  }
  if(revocation)script.intents.push({kind:'act',domain:'treaties',action:'revokeAccess',args:{...clause,effectiveWeekIndex:revocation},
    seatId:'hostLord',intentId:'notice',sequence:2,weekIndex:revocation-4});
  for(const weekIndex of [3,5])script.intents.push({kind:'sendGrain',fromCityId:'S',toCityId:'T',amount:7,
    seatId:'lord',intentId:'grain'+weekIndex,sequence:0,weekIndex});
  return script;
}
function run(script:Script,reverse=false){
  if(reverse){
    script.genesis.cities.reverse();script.genesis.roads.reverse();script.genesis.seats.reverse();
    script.intents.reverse();script.domains!.reverse();
  }
  let s=createWorld(script,rules,digest);
  while(s.state.weekIndex<6)s=advance(s,digest,reverse?'reverse':'forward');
  return s;
}
function events(s:Session,week:number,kind:string){
  return s.commits.find(c=>c.kind==='week'&&c.period===week)!.events.filter(e=>e.kind===kind);
}
function governed(s:Session,week:number){
  return events(s,week,'governed').find(e=>(e.data as {cityId:string}).cityId==='S')!.data;
}

test('ROUTE-001: only a treaties script can declare foreign roads; this grants no access',()=>{
  const {genesis,facts,intents}=passage(9);
  const raw={genesis,facts,intents:intents.filter(i=>i.kind==='sendGrain')};
  expect(()=>parseGenesis(genesis)).toThrow(/one faction/);
  expect(()=>parseScript(raw)).toThrow(/one faction/);
  expect(()=>parseScript({...raw,domains:['politics']})).toThrow(/one faction/);
  const script=parseScript({...raw,domains:['treaties']});
  for(const to of ['S','absent'])expect(()=>parseScript({...script,genesis:{...genesis,roads:[{...genesis.roads[1]!,to}]}})).toThrow(/roads/);
  const s=run(script);
  expect(governed(s,3)).toMatchObject({route:null,efficiency:250});
  expect(events(s,3,'rejected')[0]?.data).toMatchObject({id:'grain3',reason:'NO_PATH'});
  expect(s.state.shipments).toEqual([]);
});

for(const [mode,end,revoke] of [['valid',9],['expired en route',3],['revoked en route',9,4],['expired at ETA',4],['revoked at ETA',9,5]] as const){
  test(`G05 GOV-003 / DIP-003: week 3 + 2, ${mode}`,()=>{
    const s=run(passage(end,revoke)),lost=revoke??end+1;
    expect(events(s,0,'agreementMatched')).toHaveLength(1);
    if(revoke)expect(events(s,revoke-4,'accessNotice')[0]?.data).toMatchObject({effectiveWeekIndex:revoke});
    expect(events(s,2,'officerAdvanced')[0]?.data).toMatchObject({nodeId:'S',status:'stranded',etaWeekIndex:null});
    expect(events(s,3,'officerAdvanced')[0]?.data).toMatchObject({nodeId:'X',status:'travel',etaWeekIndex:5});
    expect(governed(s,3)).toMatchObject({route:{path:['A','T','X','S'],cost:3}});
    expect(events(s,3,'dispatched')[0]?.data).toMatchObject({intentId:'grain3',dueWeekIndex:5});
    const arrivals=s.commits.flatMap(c=>c.events).filter(e=>e.kind==='officerArrived');
    const officer=s.state.seats.find(a=>a.id==='officer')!;
    if(lost<=5){
      expect(events(s,lost,'accessChanged')[0]?.data).toMatchObject({allowed:false,effectiveWeekIndex:lost});
      expect(events(s,lost,'officerAdvanced')[0]?.data).toMatchObject({nodeId:'X',status:'stranded',etaWeekIndex:null});
      expect(project(s,'officer').domains.politics).toMatchObject({scope:[],appointments:[{status:'stranded',etaWeekIndex:null}]});
      expect(officer).toMatchObject({role:'general',cityId:'S'});
      expect(s.state.seats.some(a=>a.cityId==='T'&&a.role==='governor')).toBeFalse();
      expect(arrivals).toEqual([]);expect(events(s,5,'reliefRecorded')).toEqual([]);
      expect(governed(s,lost)).toMatchObject({route:null,efficiency:250});
      expect(events(s,5,'rejected')[0]?.data).toMatchObject({id:'grain5',reason:'NO_PATH'});
      if(lost===4)expect(s.state.shipments).toMatchObject([{nodeId:'X',dueWeekIndex:null}]);
    }else{
      expect(arrivals).toHaveLength(1);
      expect(arrivals[0]).toMatchObject({phase:'W0',data:{weekIndex:5,cityId:'T'}});
      expect(officer).toMatchObject({role:'governor',cityId:'T'});
      expect(events(s,5,'reliefRecorded')).toHaveLength(1);
      expect(events(s,5,'delivered')[0]?.data).toMatchObject({intentId:'grain3',amount:7});
    }
    expect(run(passage(end,revoke),true).commits).toEqual(s.commits);
    if(revoke===4)expect(restore(save(s,digest),rules,digest).commits).toEqual(s.commits);
  });
}

test('GOV-001 / GOV-003: personnel and pacification need a live route, not just a declared road',()=>{
  for(const allowed of [false,true]){
    const script=passage(allowed?9:3);
    script.intents=script.intents.filter(i=>i.intentId!=='appoint');
    const common={kind:'act',domain:'politics',seatId:'lord',weekIndex:4} as const;
    script.intents.push({...common,action:'appoint',intentId:'name',sequence:0,args:{cityId:'S',targetSeatId:'officer'}},
      {...common,action:'pacify',intentId:'peace',sequence:1,args:{cityId:'S'}});
    const s=run(script);
    expect(events(s,4,'officerArrived')).toHaveLength(allowed?1:0);
    expect(events(s,4,'pacificationOrdered')).toHaveLength(allowed?1:0);
    if(!allowed)expect(events(s,4,'rejected').map(e=>e.data)).toMatchObject([
      {id:'name',reason:'CITY_ISOLATED'},{id:'peace',reason:'CITY_ISOLATED'}]);
  }
});
