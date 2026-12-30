// Zero-random v2.1 scenario checker, not a general game engine. No file writes.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sum = xs => xs.reduce((a,b)=>a+b,0);
const roundDiv = (n,d) => {assert(d>0n); return Number((2n*n+d)/(2n*d));}; // nonnegative only
const ceilDiv = (n,d) => Number((BigInt(n)+BigInt(d)-1n)/BigInt(d));
const floorDiv = (n,d) => Number(BigInt(n)/BigInt(d));
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v==='object') return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));
  if(typeof v==='number') assert(Number.isSafeInteger(v));
  return v;
}
const digest = x => createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const byId=(x,y)=>x<y?-1:x>y?1:0;
// Only own, undirected edges. Enumerate all simple paths for this tiny graph.
const edges=[['A','B',1],['B','C',1],['A','D',2],['D','C',2]];
function route(closed,roads){
  const options=[];
  function visit(path,cost){
    const at=path.at(-1);
    if(at==='C'){options.push({path,cost});return;}
    for(const [a,b,n] of roads){
      assert(n>0);const next=at===a?b:at===b?a:null;
      if(next&&!closed.includes(next)&&!path.includes(next))visit(path+next,cost+n);
    }
  }
  visit('A',0);
  return options.sort((a,b)=>a.cost-b.cost||byId(a.path,b.path))[0]??null;
}
function govern(s,r,siege){
  if(!r)return 250;
  const distance={2:920,4:860}[r.cost];
  const path=r.path==='ABC'?960:970; // B one ferry, D one mountain; clear, no facilities
  const ability=roundDiv(BigInt(6*s.cityMorale+4*70),10n);
  const execution=600+4*ability-50; // observing, clarity=70, opening alienation<40
  const local=1000-(s.shortage?80:0)-(siege?150:0);
  const product=[distance,path,1000,execution,local].reduce((a,b)=>a*BigInt(b),1n);
  return Math.max(250,Math.min(1000,roundDiv(product,1000n**4n)));
}
function pressure(e,shortage,siege){
  const base=e<400?6:e<650?3:e<850?1:0;
  return base===0?0:base+2*Number(shortage)+Number(siege);
}
const defaults={pageDifficulty:65,extended:false,stock:0,seal:true,siege:true,proof:'W5',culprit:'F',
  famineOutside:false,emptyIsHungry:false,shipment:false,streetMorale:9,desertionPermille:40};
const weekStages=['W0','W1','W2','W3','W4','W5','W6'];
const monthStages=['M0','M1','M2','M3','M4'];
const closeStages=['C1','C2','C3','C4','C5','C6'];
function phase(s,k){s.phases.push(k);}
function once(s,key,apply){if(Object.hasOwn(s.posted,key))return false;apply();s.posted[key]=true;return true;}
function commit(s,chain,kind,index,events){
  const record={kind,index,prevHash:chain.at(-1)?.hash??s.genesisHash,events,stateHash:digest(s)};
  if(kind==='month')record.weekRefs=chain.map(c=>c.hash);
  chain.push({...record,hash:digest(record)});
}
function setup(p){
  assert(p.stock>=0&&Number.isInteger(p.stock)&&p.desertionPermille>=30&&p.desertionPermille<=50);
  const s={genesisHash:digest({p,edges,fixture:'ford-v1'}),phases:[],closed:[],mapVersion:0,posted:{},
    cityMorale:70,alienation:19,morale:70,troopCount:100,deserted:0,shortage:false,risks:[],
    budget:{},caseFile:null,applied:[],deferred:[],credibility:{E:90,F:90},loss:0,
    cities:{C:{grain:p.stock,gold:0,agriculture:0,commerce:0}},ledger:[],ration:[],weeks:[]};
  if(p.extended){
    s.control={militaryControlId:'F',administrationId:'F',legalOwnerId:'F'};
    s.assault={gateDurability:10,cityMorale:p.streetMorale,resistanceLeft:null,won:false};
    s.cities.G={grain:0,gold:0,agriculture:0,commerce:0};
    Object.assign(s.cities,{
    A:{grain:20,gold:100,agriculture:50,commerce:25},E:{grain:0,gold:0,agriculture:5,commerce:10},F:{grain:0,gold:0,agriculture:10,commerce:10}});
  }
  for(const k of monthStages){
    phase(s,k);
    if(k==='M0'&&p.extended)s.budget.cityWorkOrder=1+floorDiv(80,40);
    // No negotiable treaties or new strategic orders. At M4 lock the manual monthly plan.
    if(k==='M4')for(const c of Object.values(s.cities)){
      c.open={grain:c.grain,gold:c.gold};c.plan={grain:c.agriculture*8,gold:c.commerce*8};
    }
  }
  return s;
}
function post(s,w,id,asset,kind,amount){
  const k=[w,id,asset,kind].join(':');
  return once(s,k,()=>{s.cities[id][asset]+=amount;assert(s.cities[id][asset]>=0);s.ledger.push({w,id,asset,kind,amount});});
}
function feed(s,w,id,n){
  const need=ceilDiv(n*30,1000),paid=Math.min(need,s.cities[id].grain);
  if(post(s,w,id,'grain','ration',-paid))s.ration.push({w,id,need,paid,shortfall:need-paid});
  return s.ration.find(x=>x.w===w&&x.id===id);
}
function observe(s){
  const f=s.caseFile;
  return {loss:s.loss,credibility:{...s.credibility},...(f?.announced?{liableFactionId:f.actorId}:{})};
}
function prove(s,p,stage){
  const f=s.caseFile;assert(f?.inspected&&f.confidence==='suspected'&&f.internalLiability===p.culprit);
  Object.assign(f,{actorId:p.culprit,confidence:'confirmed',establishedPhase:stage,responsibilityId:`raid1:${p.culprit}`});
}
function settle(s,records){
  for(const r of records){
    if(r.confidence!=='confirmed'||s.applied.includes(r.responsibilityId))continue;
    s.credibility[r.actorId]-=Math.min(s.credibility[r.actorId],50,25);
    s.applied.push(r.responsibilityId);
  }
}
// BTL-012 subcase: one deployed, uncontested 100-person siege formation. No street defenders.
function assaultRound(s){
  const a=s.assault;
  if(a.won)return;
  if(a.gateDurability>0){
    const hit=roundDiv(100n*100n*1500n,1000n**2n);
    a.gateDurability=Math.max(0,a.gateDurability-hit);
    if(!a.gateDurability)a.resistanceLeft=floorDiv(a.cityMorale,10);
  }else if(a.resistanceLeft>0)a.resistanceLeft--;
  else a.won=true;
}
function moraleTopup(alreadyApplied,due){return Math.max(0,due-alreadyApplied);}
function week(s,p,w,roads,reverse,badPoint){
  phase(s,'W0');const siege=p.siege&&w===2;
  const r=route(s.closed,roads),e=govern(s,r,siege);
  const militaryView=s.control?.militaryControlId;
  if(p.extended){
    s.budget.weeklyActionsLeft=Math.min(5,3+floorDiv(80,40));
    if(w===2)once(s,'inquiry',()=>{
      assert(s.caseFile&&s.budget.weeklyActionsLeft>0&&s.budget.cityWorkOrder>=2);
      const spent=2; s.budget.weeklyActionsLeft--;s.budget.cityWorkOrder-=spent;
      s.caseFile.inspected=true;s.caseFile.threshold=[0,35,65,90][spent];
    });
  }
  phase(s,'W1'); // stationed garrison; scheduled commercial raid is external, not a simulated combat
  if(p.extended&&w===1&&post(s,w,'A','gold','raid',-30))s.loss+=30;
  // A separate trial: a reserved delivery service, 3 units at each W1 if authorized and connected.
  // This is a capacity abstraction, not a march or ETA model. A has enough opening stock.
  if(p.extended&&p.shipment&&r){
    post(s,w,'A','grain','sent',-3);post(s,w,'C','grain','received',3);
  }
  phase(s,'W2');
  const ids=Object.keys(s.cities);if(reverse)ids.reverse();
  for(const id of ids.sort())for(const asset of ['grain','gold']){
    const qty=s.cities[id].plan[asset],q=floorDiv(qty,4);
    post(s,w,id,asset,'produce',w===3?qty-3*q:q);
  }
  const ration=feed(s,w,'C',s.troopCount);
  if(p.extended)feed(s,w,'E',100); // separate authorized supply, never C
  s.shortage=ration.shortfall>0;
  phase(s,'W3'); // no reinforcements
  phase(s,'W4'); // C is only encircled. G has a separate E vs F assault.
  if(p.extended)assaultRound(s);
  const hunger=s.shortage||(p.emptyIsHungry&&s.cities.C.grain===0);
  phase(s,'W5');
  let fled=0;
  if(siege&&hunger){
    fled=roundDiv(BigInt(s.troopCount*p.desertionPermille),1000n);
    s.troopCount-=fled;s.deserted+=fled;s.cityMorale=Math.max(0,s.cityMorale-2);
  }
  if((siege&&hunger)||(!siege&&p.famineOutside&&s.shortage))s.morale=Math.max(0,s.morale-moraleTopup(0,6));
  s.risks.push(pressure(e,s.shortage,siege));
  if(p.extended){
    if(s.assault.won && s.control.militaryControlId!=='E'){
      s.control.militaryControlId='E';s.mapVersion++;s.takenAt=w;
    }
    if(w===1)s.caseFile={confidence:'unknown',actorId:null,announced:false,occurredWeekIndex:w,internalLiability:p.culprit};
    if(w===2&&s.caseFile.inspected&&p.pageDifficulty<=s.caseFile.threshold)Object.assign(s.caseFile,{confidence:'suspected',suspectId:'F'});
    if(w===3&&p.proof==='W5')prove(s,p,'W5');
  }
  if(p.seal&&w<3){
    if(w===0)s.closed.push('B');else if(w===1)s.closed.push('D');else s.closed=s.closed.filter(x=>x!=='B');
    s.mapVersion++;
  }
  // Inject an undeclared point at the candidate boundary; rollback must discard this draft.
  const registry=new Set();
  if(badPoint&&!registry.has(badPoint))throw Error('ROLL_UNREGISTERED');
  phase(s,'W6');
  const row={weekIndex:w,path:r?.path??null,routeWeeks:r?.cost??null,governanceEfficiencyPermille:e,
    autonomous:e<400,need:ration.need,paid:ration.paid,grain:s.cities.C.grain,fled,troopCount:s.troopCount,
    morale:s.morale,cityMorale:s.cityMorale,risk:s.risks.at(-1),alienation:s.alienation};
  if(p.extended)Object.assign(row,{militaryView,control:{...s.control},assault:{...s.assault},publicView:observe(s),investigator:s.caseFile?.confidence??'none',budget:{...s.budget}});
  s.weeks.push(row);assert.equal(s.troopCount+s.deserted,100);
  return row;
}
function close(s,p){
  phase(s,'C1'); // no transfer at C; recognize the unique final occupant at G
  if(s.control){s.control.administrationId=s.control.militaryControlId;s.control.legalOwnerId=s.control.militaryControlId;}
  phase(s,'C2');
  for(const [id,c] of Object.entries(s.cities))for(const asset of ['grain','gold']){
    const entries=s.ledger.filter(x=>x.id===id&&x.asset===asset);
    assert.equal(sum(entries.filter(x=>x.kind==='produce').map(x=>x.amount)),c.plan[asset]);
    assert.equal(c[asset],c.open[asset]+sum(entries.map(x=>x.amount)));
  }
  assert.equal(sum(s.ledger.filter(x=>['sent','received'].includes(x.kind)).map(x=>x.amount)),0);
  const demand=sum(s.ration.map(x=>x.need)),supply=sum(Object.values(s.cities).map(x=>x.plan.grain));
  s.marketIndexPermille=1000+150*Math.sign(demand-supply);
  phase(s,'C3');s.alienation=Math.min(100,s.alienation+ceilDiv(sum(s.risks),4));
  if(s.caseFile)settle(s,[s.caseFile,s.caseFile]); // two references to the same fact
  phase(s,'C4');
  if(p.extended&&p.proof==='C4'){prove(s,p,'C4');s.deferred.push({...s.caseFile});}
  if(s.caseFile?.confidence==='confirmed')s.caseFile.announced=true;
  phase(s,'C5'); // month 1, not season end
  phase(s,'C6');
  assert.deepEqual(s.phases,[...monthStages,...Array(4).fill(weekStages).flat(),...closeStages]);
  return {alienation:s.alienation,marketIndexPermille:s.marketIndexPermille,publicView:observe(s),deferred:s.deferred.length,...(p.extended?{control:{...s.control}}:{})};
}
function run(params={},options={}){
  const p={...defaults,...params},chain=[],roads=options.reverse?[...edges].reverse():edges;
  let s=setup(p),rejected=0;
  for(let w=0;w<4;w++){
    const draft=structuredClone(s);let row;
    try{row=week(draft,p,w,roads,options.reverse,options.failFourth&&w===3?'trial.undeclared':null);}
    catch(error){
      if(error.message!=='ROLL_UNREGISTERED'||!options.failFourth||w!==3)throw error;
      assert.equal(chain.length,3);assert.equal(digest(s),chain[2].stateHash);
      assert.notEqual(digest(draft),digest(s));
      rejected++;w--;options={...options,failFourth:false};continue;
    }
    s=draft;commit(s,chain,'week',w,row);
  }
  // No month writes become visible until commit succeeds. Probe C6 failure on a private copy.
  if(options.failMonth){
    const failed=structuredClone(s);close(failed,p);
    assert.notEqual(digest(failed),digest(s));assert.equal(chain.length,4);
    assert.equal(chain[3].stateHash,digest(s));assert.equal(s.applied.length,0);
    rejected++;
  }
  const candidate=structuredClone(s),receipt=close(candidate,p);commit(candidate,chain,'month',0,receipt);s=candidate;
  assert.equal(chain.length,5);assert.deepEqual(chain[4].weekRefs,chain.slice(0,4).map(c=>c.hash));
  for(const [i,c] of chain.entries()){
    const {hash,...body}=c;assert.equal(hash,digest(body));assert.equal(c.prevHash,i?chain[i-1].hash:s.genesisHash);
  }
  return {p,s,chain,rejected};
}
const base=run(),extended=run({extended:true});
assert.deepEqual([0,5,6,8].map(n=>moraleTopup(n,6)),[6,1,0,0]);
const retryClose=run({extended:true},{failMonth:true});assert.equal(retryClose.rejected,1);assert.deepEqual(retryClose.chain,extended.chain);
const tooDifficult=run({extended:true,pageDifficulty:66,proof:'none'});assert.equal(tooDifficult.s.caseFile.confidence,'unknown');
assert.deepEqual(extended.s.weeks.map(w=>w.investigator),['none','unknown','suspected','confirmed']);
assert.equal(extended.s.marketIndexPermille,850);assert.equal(base.s.marketIndexPermille,1150);
assert.equal(extended.s.ledger.filter(x=>x.kind==='raid').length,1);
const {weeks}=base.s;
assert.deepEqual(weeks.map(x=>x.path),['ABC','ADC',null,'ABC']);
assert.deepEqual(weeks.map(x=>x.routeWeeks),[2,4,null,2]);
assert.deepEqual(weeks.map(x=>x.fled),[0,0,4,0]);assert(weeks[2].autonomous);
assert.deepEqual(weeks.map(x=>x.grain),[0,0,0,0]);assert.equal(base.s.troopCount,96);
assert(weeks.every(x=>x.alienation===19));assert.equal(base.s.alienation,24);
assert.deepEqual(run({extended:true},{reverse:true}).chain,extended.chain);
const retry=run({extended:true},{failFourth:true});assert.equal(retry.rejected,1);assert.deepEqual(retry.chain,extended.chain);
assert.equal(extended.s.cities.A.gold,270);assert.equal(extended.s.cities.E.grain,28);
assert.equal(extended.s.budget.cityWorkOrder,1);assert.equal(extended.s.weeks[2].budget.weeklyActionsLeft,4);
assert.equal(extended.s.credibility.F,65);assert.equal(extended.s.applied.length,1);
const hidden=run({extended:true,proof:'none'}),other=run({extended:true,proof:'none',culprit:'E'});
assert.notEqual(hidden.s.caseFile.internalLiability,other.s.caseFile.internalLiability);
assert.deepEqual(hidden.s.weeks.map(x=>x.publicView),other.s.weeks.map(x=>x.publicView));
assert.deepEqual(observe(hidden.s),observe(other.s));assert.equal(hidden.s.credibility.F,90);
const late=run({extended:true,proof:'C4'});assert.equal(late.s.credibility.F,90);assert.equal(late.s.deferred.length,1);
const next=structuredClone(late.s);settle(next,next.deferred);settle(next,next.deferred);assert.equal(next.credibility.F,65);
function snapshot({s}){return {fled:s.deserted,morale:s.morale,remaining:s.troopCount,alienation:s.alienation,shortfall:sum(s.ration.filter(x=>x.id==='C').map(x=>x.shortfall)),grain:s.cities.C.grain};}
const controls=Object.fromEntries(Object.entries({baseline:{},openRoad:{seal:false},noSiege:{siege:false},ordinaryFamine:{famineOutside:true},reserve8:{stock:8},reserve9:{stock:9},reserve9Empty:{stock:9,emptyIsHungry:true},reserve10:{stock:10},reserve12:{stock:12},lowDesertion:{desertionPermille:30},highDesertion:{desertionPermille:50}}).map(([id,p])=>[id,snapshot(run(p))]));
assert.equal(controls.noSiege.fled,0);assert.equal(controls.openRoad.fled,4);
assert.deepEqual([controls.reserve8.fled,controls.reserve9.fled,controls.reserve9Empty.fled,controls.reserve10.fled],[4,0,4,0]);
assert.equal(controls.ordinaryFamine.morale,46);assert.equal(controls.reserve12.shortfall,0);
const duplicate=structuredClone(extended.s);const before=digest(duplicate);feed(duplicate,3,'C',96);assert.equal(digest(duplicate),before);
const shipment=run({extended:true,shipment:true}),intact=run({extended:true,seal:false,shipment:true});
assert.deepEqual(shipment.s.weeks.map(x=>x.paid),[3,3,0,3]);assert.equal(shipment.s.deserted,4);
assert.equal(intact.s.deserted,0);assert.equal(intact.s.cities.A.grain,408);
assert.deepEqual(extended.s.weeks.map(x=>x.militaryView),['F','F','E','E']);
assert.deepEqual(extended.s.weeks.map(x=>x.control.legalOwnerId),['F','F','F','F']);
assert.equal(extended.s.control.legalOwnerId,'E');
const street=[9,10,19,20,29,30].map(cityMorale=>{
  const {s}=run({extended:true,streetMorale:cityMorale});
  return {cityMorale,takenWeek:s.takenAt===undefined?null:s.takenAt+1,owner:s.control.legalOwnerId};
});
assert.deepEqual(street.map(x=>x.takenWeek),[2,3,3,4,4,null]);
const report={street,delivery:{shipment:snapshot(shipment),intact:snapshot(intact)},fixture:'ford-v1',profile:'zero',weeks,controls,extended:extended.s.weeks,month:extended.chain.at(-1).events,
  late:late.chain.at(-1).events,isolatedNextC3:next.credibility.F,commits:extended.chain.map(c=>c.hash),
  verified:['PACK-002','BTL-012','WAR-010','39-stage order','inventory','headcount','reordered inputs','week and month retry','same-source morale delta','inspection threshold','duplicate ration','public projection pair','late evidence']};
console.log(JSON.stringify(process.argv.includes('--trace')?{base,extended,late,report}:report,null,2));
