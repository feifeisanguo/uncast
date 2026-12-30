import {expect,test} from 'bun:test';
import type {Frame,Notice,Params} from '../protocol/domain.ts';
import type {Seat} from '../protocol/model.ts';
import {blankVisibility,capture,officeScope,since,type Visibility} from '../engine/core/visibility.ts';
import {deepFreeze} from '../engine/core/canonical.ts';

const ruler:Seat={id:'r',factionId:'A',role:'ruler',characterId:'king',weeklyActionLimit:6};
const local:Seat={...ruler,id:'g',role:'governor',cityId:'X',characterId:'local'};
const general:Seat={...local,id:'a',role:'general',characterId:'lead'};
const clerk:Seat={...ruler,id:'m',role:'minister',characterId:'clerk'};
const binding=(s:Seat)=>({seatId:s.id,characterId:s.characterId??s.id,factionId:s.factionId});
function frame(seats=[ruler,local,general,clerk],weekIndex=4){
  const cities=['X','Y','Z','P'].map(id=>({id,ownerId:id==='Z'?'B':'A',capitalId:id,agriculture:0,commerce:0,
    grain:1,gold:2,cityMorale:60,citySecurity:60,alienation:0,shortage:false}));
  const world:Frame={worldId:'index',worldSeed:'seed',weekIndex,randomProfile:'zero',seats,cities,
    rosters:[],roads:[],remaining:[],letters:{},controls:cities.map(({id,ownerId})=>({cityId:id,legalOwnerId:ownerId,
      administrationId:ownerId,militaryControlId:'A',gateDurability:0,resistanceLeft:null})),
    units:cities.map(c=>({id:'u'+c.id,ownerId:'A',cityId:c.id,rationLineId:'line',troopCount:40,morale:60,deserted:0,routed:0}))};
  const authority=seats.map(s=>({...binding(s),role:s.role==='general'?'commander':s.role,limit:3,
    cityIds:s.role==='general'?[]:['X','Y','Z','P']}));
  const commands=[{...binding(general),unitId:'uY',status:'obey'},{...binding(general),unitId:'uZ',status:'obey'},
    {...binding(general),unitId:'uP',status:'obey'}];
  return {...world,pendingAccess:['P'],domains:{politics:{authority,commands,suspended:[binding(clerk)]},
    life:{lives:[{id:'dead',deathEventId:'death'}]}}};
}
const notice=(kind:string,data:unknown,ledger:Notice['ledger']='material'):Notice=>({kind,data,ledger});
const loss=notice('lossObserved',{loss:3,actorId:'hidden'},'information');
const receipt=(id:string,extra:Params={})=>notice('accepted',{seatId:'g',id,...extra},'authority');
const produced=(cityId:string,grain:number)=>notice('produced',{cityId,grain});
const row=(kind:string,data:Params)=>({kind,data});
function page(seat:Seat,entries:ReturnType<typeof row>[],start=1,weekIndex=3,phase='W6'){
  return entries.map((entry,i)=>({seatId:seat.id,seq:start+i,weekIndex,phase,...entry}));
}

test('INF-001: object buckets retain distinct receipts, crop endpoints and separate command from administration',()=>{
  const dead={...local,id:'d',characterId:'dead'},posted={...general,id:'p',characterId:'post',cityId:'Z'};
  const world=frame([ruler,local,general,clerk,posted,dead]);
  const transfer=notice('dispatched',{fromCityId:'X',toCityId:'Y',amount:7,ownerId:'A',seatId:'g'});
  const events=[transfer,transfer,loss,produced('X',1),produced('Y',2),produced('P',3),produced('Z',4),
    notice('trained',{unitId:'uY',paid:2,morale:50}),notice('musterReleased',{unitId:'uX',amount:5}),
    notice('routeLost',{unitId:'uZ'},'information'),notice('rested',{unitId:'uP',morale:88}),
    notice('evidenceFrozen',{holderId:'a',establishedWeekIndex:1},'information'),
    notice('meritPosted',{characterId:'lead',delta:2},'authority'),
    notice('battleRound',{attackerUnitId:'uX',defenderUnitId:'enemy',attackerLoss:3,defenderLoss:10,round:4,
      attacker:{unitId:'uX'},defender:{unitId:'enemy'},supportRosters:[{unitId:'uY'}],
      strikes:[{unitId:'uY',loss:10,dead:2,wounded:8}]})];
  const v=capture(blankVisibility(),world,events,'W6');
  const hidden=[notice('dispatched',{fromCityId:'X',toCityId:'Y',amount:99,ownerId:'B'}),
    notice('unknown',{seatId:'a',unitId:'uY',cityId:'X'}),notice('trained',{unitId:'uX',paid:-1}),
    notice('evidenceFrozen',{holderId:'a',characterId:'former',establishedWeekIndex:3},'information')];
  const changed=events.map(e=>({...e,data:{...e.data as object,sourceEventId:'secret',actorId:'other'}}));
  expect(capture(blankVisibility(),world,[...hidden,...changed.toReversed()],'W6')).toEqual(v);
  const battle=row('battleRound',{unitId:'uX',loss:3,round:4}),hit=row('battleContribution',{unitId:'uY',round:4,contributed:true});
  const publicLoss=row('lossObserved',{loss:3}),x=row('produced',{cityId:'X',grain:1}),y=row('produced',{cityId:'Y',grain:2});
  const full=row('dispatched',{fromCityId:'X',toCityId:'Y',amount:7}),partial=row('dispatched',{fromCityId:'X',amount:7});
  const release=row('musterReleased',{unitId:'uX',amount:5}),route=row('routeLost',{unitId:'uZ'});
  expect(since(v,ruler,0)).toEqual(page(ruler,[hit,battle,full,full,publicLoss,release,x,y,route,row('trained',{unitId:'uY',paid:2,morale:50})]));
  expect(since(v,local,0)).toEqual(page(local,[battle,partial,partial,publicLoss,release,x]));
  expect(since(v,general,0)).toEqual(page(general,[hit,battle,row('evidenceFrozen',{establishedWeekIndex:1}),publicLoss,
    row('meritPosted',{delta:2}),row('trained',{unitId:'uY',morale:50})]));
  expect(since(v,posted,0)).toEqual(page(posted,[publicLoss,route]));
  for(const seat of [dead,clerk])expect(since(v,seat,0)).toEqual(page(seat,[publicLoss]));
  for(const seat of world.seats){
    const scope=officeScope(world,seat,undefined,{phase:'W6',prior:undefined,grant:undefined});
    expect(v.inboxes.find(b=>b.seatId===seat.id)).toMatchObject({cities:[...scope.cities].sort(),units:[...scope.units].sort()});
  }
});

test('VIEW-001: same person keeps old pages across offices, successor starts at public history only',()=>{
  const week=deepFreeze(capture(blankVisibility(),frame([local]),[loss,receipt('old'),produced('X',8),produced('Y',10)],'W6'));
  const promoted:Seat={...local,role:'ruler',controller:'ai'};
  const close=capture(week,frame([promoted]),[produced('X',9),produced('Y',11)],'C6');
  const next=capture(close,frame([promoted],5),[produced('Y',12),produced('X',10),
    notice('authorityFrozen',{...binding(promoted),roles:['ruler'],scope:['Y']},'authority')],'W6');
  const expected=[...page(local,[row('accepted',{id:'old'}),row('lossObserved',{loss:3}),row('produced',{cityId:'X',grain:8})]),
    ...page(local,[row('produced',{cityId:'X',grain:9})],4,3,'C6'),...page(local,[row('produced',{cityId:'Y',grain:12})],5,4)];
  for(let after=0;after<=6;after++)expect(since(next,promoted,after)).toEqual(expected.slice(after));
  const heir={...promoted,characterId:'heir'};
  const changed=capture(next,frame([heir],6),[receipt('old-seat'),receipt('mine',{characterId:'heir'}),
    receipt('stale',{characterId:'local'}),produced('Y',13)],'W6');
  expect(since(changed,promoted,0)).toEqual([]);
  expect(since(changed,heir,0)).toEqual([...page(heir,[row('lossObserved',{loss:3})]),
    ...page(heir,[row('accepted',{id:'mine'}),row('produced',{cityId:'Y',grain:13})],2,5)]);
  const foreign={...heir,factionId:'B'};
  const transferred=capture(changed,frame([foreign],6),[receipt('bare'),produced('Y',14)],'C6');
  expect(since(transferred,foreign,0)).toEqual(page(foreign,[row('lossObserved',{loss:3})]));
  expect(since(transferred,heir,0)).toEqual([]);
});

test('ROLE-001: legacy snapshot access is wider than the sealed inbox; a retained seat cannot authenticate',()=>{
  const legacy:Seat={id:'g',factionId:'A',weeklyActionLimit:3};
  const {domains,...world}=frame([legacy]);
  expect([...officeScope(world,legacy).cities]).toEqual(['X','Y']);
  expect(officeScope(world,local).active).toBeFalse();
  const v=capture(blankVisibility(),world,[receipt('legacy'),loss,produced('X',5)],'W6');
  expect(since(v,legacy,0)).toEqual(page(legacy,[row('accepted',{id:'legacy'}),row('lossObserved',{loss:3})]));
  expect(since(v,local,0)).toEqual([]);
});

test('INF-001: unrelated seats do not revisit every personal notice or authority row',()=>{
  const seats=Array.from({length:128},(_,i)=>({...clerk,id:'s'+i,characterId:'c'+i}));
  const world=frame(seats);
  let reads=0;
  function observe<T extends {seatId:string}>(record:T){
    return new Proxy(record,{get(target,key){if(key==='seatId')reads++;return Reflect.get(target,key);}});
  }
  const politics=world.domains.politics;
  politics.authority=politics.authority.map(observe);
  const events=seats.map(s=>notice('accepted',observe({seatId:s.id,id:'order.'+s.id}),'authority'));
  const v=capture(blankVisibility(),world,events,'W6');
  for(const seat of seats)expect(since(v,seat,0)).toEqual(page(seat,[row('accepted',{id:'order.'+seat.id})]));
  expect(reads).toBeLessThan(12*seats.length);
});

test('VIEW-001: late reconnect seeks variable-sized historical pages without reading the prefix',()=>{
  const v:Visibility=blankVisibility();
  const pages:Visibility['public']['pages']=[];
  const expected:ReturnType<typeof page>=[];
  for(let weekIndex=0;weekIndex<512;weekIndex++){
    const start=expected.length+1,entries=Array.from({length:1+weekIndex%4},(_,i)=>row('lossObserved',{loss:weekIndex*4+i}));
    pages.push({weekIndex,start,entries,phase:'W6'});
    expected.push(...page(local,entries,start,weekIndex));
  }
  let reads=0;
  const observed=new Proxy(pages,{get(target,key){if(typeof key==='string'&&/^\d+$/.test(key))reads++;return Reflect.get(target,key);}});
  v.inboxes.push({...binding(local),cities:[],units:[],pages:observed,length:expected.length});
  expect(since(v,local,expected.length-2)).toEqual(expected.slice(-2));
  expect(reads).toBeLessThan(16);
  for(const n of [0,1,2,3,10,511,expected.length-4,expected.length])expect(since(v,local,n)).toEqual(expected.slice(n));
  for(const n of [-1,-0,1.5,NaN,Infinity])expect(since(v,local,n)).toEqual([]);
});
