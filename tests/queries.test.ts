import {expect,test} from 'bun:test';
import {domainInputs} from '../engine/core/queries.ts';

const domains={
  politics:{pools:[{factionId:'A',factionQuota:0,tacticalReserve:2},{factionId:'B',factionQuota:3,tacticalReserve:4}],
    suspended:[{seatId:'lord',characterId:'old',reason:'private'}]},
  economy:{tech:[{factionId:'B',nodeId:'forge',chainId:'private',cost:12}],zones:[{theaterId:'east',cityId:'city',price:20}]},
  war:{campaigns:[{seatId:'general',ended:false,source:'private'},{seatId:'retired',ended:true}]},
  life:{lives:[{id:'old',fame:42,titleBonusPermille:50,deckIndex:9}]}
};

test('ROLE-002 / INF-007/011: intel receives quota and node membership, never pools or blueprints',()=>{
  const q=domainInputs('intel',domains,{},[]);
  expect(Object.isFrozen(q)).toBeTrue();
  expect(Object.keys(q).sort()).toEqual(['factionQuota','hasTechNode','sharedBudget']);
  expect(q.sharedBudget).toBeTrue();
  expect(q.factionQuota!('A')).toBe(0);
  expect(q.factionQuota!('B')).toBe(3);
  expect(q.factionQuota!('other')).toBeUndefined();
  expect(q.hasTechNode!('B','forge')).toBeTrue();
  expect(q.hasTechNode!('A','forge')).toBeFalse();
  expect(q.hasTechNode!('B','private')).toBeFalse();
  const standalone=domainInputs('intel',{},{},[]);
  expect(standalone.factionQuota).toBeUndefined();
  expect(standalone.hasTechNode!('B','forge')).toBeFalse();
  expect(domainInputs('unknown',domains,{},[])).toEqual({});
});

test('LIFE-002/003: suspension respects seat and character; campaigns end independently',()=>{
  const court={scores:[{factionId:'A',credibility:60,published:90}],cases:['private']};
  const q=domainInputs('life',domains,{court,coefficients:{grainPerThousand:25,other:42}},[]);
  expect(Object.keys(q).sort()).toEqual(['credibility','supplyRates','suspended']);
  expect(q.suspended!('lord','old')).toBeTrue();
  expect(q.suspended!('lord','new')).toBeFalse();
  expect(q.suspended!('other','old')).toBeFalse();
  expect(q.suspended!('general','new')).toBeTrue();
  expect(q.suspended!('retired','old')).toBeFalse();
  expect(q.credibility).toEqual([{factionId:'A',credibility:60}]);
  expect(q.supplyRates).toEqual({grain:25,desertion:40,hunger:6});
  expect(Object.isFrozen(q.credibility)).toBeTrue();
  expect(Object.isFrozen(q.credibility![0])).toBeTrue();
  expect(domainInputs('life',{},{},[]).suspended).toBeUndefined();
});

test('DIP-001/003: passage, peace and trade expose distinct rights, not private clauses',()=>{
  const clause=(actionType:string)=>({key:actionType+'.key',beneficiary:'A',revokedAt:4,
    terms:{actionType,obligorId:'B',startWeekIndex:2,endWeekIndex:6,roadId:'road',proofRef:'private'}});
  const treaties={agreements:['passage','truce','trade','alliance'].map(clause),declarations:[],drafts:['private']};
  const states={...domains,treaties};
  const war=domainInputs('war',states,{court:{agreements:[{a:'A',b:'C',monthIndex:1}]}},[]);
  const politics=domainInputs('politics',states,{},[]);
  const economy=domainInputs('economy',states,{},[]);
  expect(Object.keys(war).sort()).toEqual(['attackBlocked','canPass','combatIds']);
  expect(Object.keys(politics).sort()).toEqual(['canPass','rewardPaymentId','voteModifiers']);
  expect(Object.keys(economy).sort()).toEqual(['accessPending','tradeRight']);
  for(const q of [war,politics]){
    expect(q.canPass!('A','B',1)).toBeFalse();
    expect(q.canPass!('A','B',2)).toBeTrue();
    expect(q.canPass!('B','A',2)).toBeFalse();
    expect(q.canPass!('A','B',4)).toBeFalse();
  }
  expect(war.attackBlocked!('B','A',3)).toBeTrue();
  expect(war.attackBlocked!('B','A',4)).toBeFalse();
  expect(war.attackBlocked!('A','C',4)).toBeTrue();
  expect(economy.tradeRight!('B','A',2,['road'],false)).toBe('trade.key');
  expect(economy.tradeRight!('B','A',2,[],false)).toBeUndefined();
  expect(economy.tradeRight!('B','A',2,[],true)).toBe('alliance.key');
  expect(economy.tradeRight!('B','A',4,['road'],true)).toBeUndefined();
  expect(politics.voteModifiers!('old')).toEqual({fame:42,titleBonusPermille:50});
  expect(politics.voteModifiers!('new')).toBeUndefined();
  expect(Object.isFrozen(politics.voteModifiers!('old'))).toBeTrue();
});

test('DIP-005: proof queries bind holder, character, victim, target and time; grants stay private',()=>{
  const seat={id:'lord',characterId:'old',factionId:'A'};
  const proof={holderId:'lord',characterId:'old',responsibilityId:'r',establishedWeekIndex:3,
    publicFactId:'court.1',grant:{releaseMonthIndex:1,releasePhase:'C4'},publicMeritId:'private'};
  const court={cases:[{incidentId:'incident',victimId:'A',actorId:'B',loss:30,proof}]};
  const q=domainInputs('treaties',domains,{court},[]);
  expect(Object.keys(q).sort()).toEqual(['heldProof','inTheater','publicCause']);
  expect(q.publicCause!('court.1','B',1)).toBeFalse();
  expect(q.publicCause!('court.1','B',2)).toBeTrue();
  expect(q.publicCause!('court.1','C',2)).toBeFalse();
  expect(q.publicCause!('incident','B',2)).toBeFalse();
  for(const change of [{id:'other'},{characterId:'new'},{factionId:'C'}])
    expect(q.heldProof!({...seat,...change},'incident',4,'B')).toBeUndefined();
  expect(q.heldProof!(seat,'incident',3,'B')).toBeUndefined();
  expect(q.heldProof!(seat,'incident',4,'C')).toBeUndefined();
  const held=q.heldProof!(seat,'incident',4,'B');
  expect(held).toEqual({actorId:'B',responsibilityId:'r',establishedWeekIndex:3});
  expect(q.heldProof!(seat,'incident',4)).toEqual(held);
  expect(Object.isFrozen(held)).toBeTrue();
});

test('ECO-012: shipment reconciliation exposes no transit path or producer references',()=>{
  const lot={seatId:'lord',ownerId:'A',intentId:'move',amount:12,fromCityId:'a',toCityId:'b',edgeId:'private',edgeLeft:2};
  const q=domainInputs('economy',domains,{shipments:[lot]},[]);
  expect(q.shipmentManifest).toEqual([{id:'["lord","move"]',amount:12,fromCityId:'a',toCityId:'b'}]);
  expect(Object.isFrozen(q.shipmentManifest)).toBeTrue();
  expect(Object.isFrozen(q.shipmentManifest![0])).toBeTrue();
  expect(Object.isFrozen(lot)).toBeFalse();
});

test('BTL-001/008: war gets combat IDs, tactics gets only frozen locks and projected techniques',()=>{
  const lock={battleId:'battle',attackerUnitId:'u',targetUnitId:'v',order:'defender'} as const;
  const technique={id:'drill',troopType:'spear',slot:1,commandCost:20,distance:1,atom:'damage',powerPermille:1200} as const;
  const extras={attacks:[{...lock,formationIds:['ally'],pursue:true}],sideWave:2,
    encounters:[{battleId:'other',attackerUnitId:'x',targetUnitId:'y'}],
    rosters:[{unitId:'u',troopType:'spear',cohorts:[{private:true}]}],
    catalog:{command:40,private:true,techniques:[{...technique,range:'weapon',secret:2}]}};
  const war=domainInputs('war',domains,extras,[]);
  expect(war.combatIds).toEqual(['u','v','ally','x','y']);
  expect(war.tacticalProfile).toBeUndefined();
  const q=domainInputs('tactics',domains,extras,[]);
  expect(Object.keys(q).sort()).toEqual(['battleLocks','sideWave','tacticalProfile']);
  expect(q.sideWave).toBe(2);
  expect(q.battleLocks).toEqual([lock]);
  expect(q.tacticalProfile!('v')).toBeUndefined();
  const p=q.tacticalProfile!('u')!;
  expect(p).toEqual({unitId:'u',command:40,aptitude:{},techniques:[technique]});
  expect(q.tacticalProfile!('u')).toBe(p);
  expect(domainInputs('tactics',domains,{...extras,catalog:undefined},[]).tacticalProfile!('u')).toBeUndefined();
  for(const projection of [q.battleLocks,q.battleLocks![0],p,p.aptitude,p.techniques,p.techniques[0]])
    expect(Object.isFrozen(projection)).toBeTrue();
});
