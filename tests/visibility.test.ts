import {expect,test} from 'bun:test';
import {blankVisibility,capture,since} from '../engine/core/visibility.ts';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import type {Frame,Notice} from '../protocol/domain.ts';
import type {Seat} from '../protocol/model.ts';

const ruler:Seat={id:'r',characterId:'first',factionId:'A',role:'ruler',weeklyActionLimit:6};
const governor:Seat={...ruler,id:'g',characterId:'local',role:'governor',cityId:'west'};
const minister:Seat={...ruler,id:'m',characterId:'advisor',role:'minister'};
const other:Seat={...ruler,id:'b',characterId:'foreign',factionId:'B'};
function frame(owner='A',weekIndex=4):Frame {
  const cities=['west','east'].map(id=>({id,ownerId:id==='west'?owner:'A',capitalId:id,agriculture:0,commerce:0,
    grain:1,gold:2,cityMorale:60,citySecurity:60,alienation:0,shortage:false}));
  const units=cities.map(c=>({id:'u.'+c.id,ownerId:c.ownerId,cityId:c.id,rationLineId:'secret',troopCount:40,morale:60,deserted:0,routed:0}));
  return {cities,units,weekIndex,worldId:'test',worldSeed:'seed',randomProfile:'zero',rosters:[],roads:[],letters:{},remaining:[],
    seats:[ruler,governor,minister,other],controls:cities.map(({id,ownerId})=>({cityId:id,legalOwnerId:ownerId,
      administrationId:ownerId,militaryControlId:ownerId,gateDurability:0,resistanceLeft:null}))};
}
const event=(kind:string,data:unknown,ledger:Notice['ledger']='information'):Notice=>({kind,data,ledger});
const production=(cityId:string,grain:number)=>event('produced',{cityId,grain,gold:0,shares:[{id:'secret'}]},'material');
const loss=event('lossObserved',{loss:30,actorId:'secret',incidentId:'hidden'});

test('VIEW-001: hidden notices, source order and private attribution do not affect replay or seq',()=>{
  const world=frame();
  const hidden=[event('incidentOpened',{seatId:'r',cityId:'west',incidentId:'secret'}),
    event('responsibilityEstablished',{liableFactionId:'secret'}),event('unknown',{seatId:'r',unitId:'u.west'}),
    event('lossObserved',null),event('lossObserved',{loss:null}),event('produced',{cityId:'west',grain:99})];
  const first=capture(blankVisibility(),world,[...hidden,loss,event('lossObserved',{loss:10})],'W6');
  const second=capture(blankVisibility(),world,[event('lossObserved',{loss:10}),event('lossObserved',{loss:30,actorId:'someone'})],'W6');
  for(const seat of world.seats){
    const expected=[10,30].map((loss,i)=>({seatId:seat.id,seq:i+1,phase:'W6',weekIndex:3,kind:'lossObserved',data:{loss}}));
    expect(since(first,seat,0)).toEqual(expected);
    expect(since(second,{...seat,controller:'ai'},0)).toEqual(expected);
    expect(since(JSON.parse(canonical(first)),seat,1)).toEqual(expected.slice(1));
    expect(since(first,seat,2)).toEqual([]);
  }
});

test('INF-001: one faction, separate offices; combat and ration never copy embedded enemy rows',()=>{
  const v=capture(blankVisibility(),frame(),[production('east',50),production('west',20),
    event('battleRound',{attackerUnitId:'secret',defenderUnitId:'u.west',defenderLoss:7,defenderDead:2,
      attackerLoss:99,battleId:'secret',defenderUnit:{rationLineId:'secret'}},'material'),
    event('fed',{cityId:'west',need:5,paid:3,shares:[{id:'secret'}]},'material')],'W6');
  expect(since(v,ruler,0)).toHaveLength(4);
  expect(since(v,minister,0)).toEqual([]);
  expect(since(v,other,0)).toEqual([]);
  const local=since(v,governor,0);
  expect(local).toEqual([{unitId:'u.west',loss:7,dead:2},{cityId:'west',need:5,paid:3},{cityId:'west',grain:20,gold:0}]
    .map((data,i)=>({seatId:'g',seq:i+1,phase:'W6',weekIndex:3,kind:['battleRound','fed','produced'][i],data})));
});

test('INF-001: neither side gets new accounts at C1; W0 grants only future notices',()=>{
  const week=deepFreeze(capture(blankVisibility(),frame(),[production('west',12)],'W6'));
  const month=capture(week,frame('B'),[event('controlSettled',{cityId:'west',legalOwnerId:'B',interimHolderId:'secret'},'authority'),
    event('alienation',{cityId:'west',alienation:60},'relationship')],'C6');
  const next=capture(month,frame('B',5),[production('west',25)],'W6');
  expect(since(week,other,0)).toEqual([]);
  expect(since(next,other,0)).toEqual([
    {seatId:'b',seq:1,weekIndex:3,phase:'C6',kind:'controlSettled',data:{cityId:'west',legalOwnerId:'B'}},
    {seatId:'b',seq:2,weekIndex:4,phase:'W6',kind:'produced',data:{cityId:'west',grain:25,gold:0}},
  ]);
  expect(since(next,governor,0)).toHaveLength(2);
  expect(since(next,governor,0)[0]).toEqual(since(week,governor,0)[0]);
  expect(since(next,ruler,2)).toEqual([]);
});

test('VIEW-001: issuer-only receipts and character-bound private conclusions, no inherited cursor',()=>{
  const week=capture(blankVisibility(),frame(),[loss,event('accepted',{seatId:'r',id:'mine',remaining:1,targetId:'secret'},'authority'),
    event('rejected',{seatId:'r',id:'second',reason:'secret'},'authority'),event('rejected',{id:'unknown'},'authority')],'W6');
  const close=capture(week,frame(),[event('pathsOffered',{seatId:'r',cardIds:['a','b']},'relationship'),
    event('pathLocked',{seatId:'r',timeout:true}),event('pathChosen',{seatId:'r',characterId:'first',cardId:'b',offerId:'secret'},'relationship')],'C6');
  const rows=since(close,ruler,0);
  expect(rows).toHaveLength(4);
  expect(rows[0]).toMatchObject({kind:'accepted',data:{id:'mine',remaining:1}});
  expect(rows[3]).toMatchObject({kind:'pathChosen',data:{cardId:'b'},seq:4});
  expect(JSON.stringify(rows)).not.toContain('secret');
  expect(since(close,minister,0)).toHaveLength(1);
  const heir={...ruler,characterId:'new'};
  const w=frame('A',5);w.seats[0]=heir;
  const next=capture(close,w,[event('accepted',{seatId:'r',id:'newOrder',remaining:0},'authority')],'W6');
  expect(since(next,ruler,0)).toEqual([]);
  expect(since(next,heir,0)).toEqual([
    {seatId:'r',seq:1,weekIndex:3,phase:'W6',kind:'lossObserved',data:{loss:30}},
    {seatId:'r',seq:2,weekIndex:4,phase:'W6',kind:'accepted',data:{id:'newOrder',remaining:0}},
  ]);
});
