// Small, isolated witnesses for competing interpretations. Not a rules selector.
import assert from 'node:assert/strict';
const sum = xs => xs.reduce((x,y)=>x+y,0);
const ceil = (n,d)=>Number((BigInt(n)+BigInt(d)-1n)/BigInt(d));
const round = (n,d)=>Number((2n*BigInt(n)+BigInt(d))/(2n*BigInt(d)));
const by = key => (a,b) => a[key]===b[key]?0:a[key]<b[key]?-1:1;
const eq = assert.deepEqual;
const units=[{forceId:'A',unitId:'z',troopCount:100},{forceId:'B',unitId:'a',troopCount:100}];
function distribute(key, input=units){
  let stock=1;const paid={},shortfall={};
  for(const u of [...input].sort(by(key))){
    const need=ceil(u.troopCount*10,1000);
    const amount=Math.min(stock,need);stock-=amount;
    paid[u.unitId]=amount;shortfall[u.unitId]=need-amount;
  }
  assert.equal(stock+sum(Object.values(paid)),1);
  return {paid,shortfall,stock};
}
const byUnit=distribute('unitId'),byForce=distribute('forceId');
eq(byUnit.paid,{a:1,z:0});eq(byForce.paid,{a:0,z:1});
for(const k of ['unitId','forceId'])eq(distribute(k),distribute(k,[...units].reverse()));
// 02,04: charge carried requests first vs free reset; independent battle windows vs global sort.
const monthCarry=[0,1].map(reserved=>({reserved,remaining:3-reserved,canAffordThree:3-reserved>=3}));
const windows=[{battleId:'X',wave:1,sequence:2},{battleId:'Y',wave:2,sequence:1}];
const award=(rows,global)=>[...rows].sort((x,y)=>(global?0:x.wave-y.wave)||x.sequence-y.sequence)[0].battleId;
const priority=[award(windows,false),award(windows,true),award([...windows].reverse(),false)];
eq(priority,['X','Y','X']);eq(monthCarry.map(x=>x.canAffordThree),[true,false]);
// 03: compare direct enrollment and reservation on a subsequently refused roster update.
function enlist(early,locked){
  const x={populationPersons:50500,troopCount:300,gold:20,reserved:0,cityWorkOrder:1};
  const pay=()=>{x.populationPersons-=55;x.troopCount+=55;x.gold-=10;x.cityWorkOrder--;};
  if(early)pay();else x.reserved=10;
  const m4={...x};x.reserved=0;
  if(!locked&&!early)pay();
  assert.equal(x.populationPersons+x.troopCount,50800);
  return {m4,w0:x};
}
const enlistment={prepaid:enlist(true,true),deferred:enlist(false,true),success:enlist(false,false)};
eq([enlistment.prepaid.w0.troopCount,enlistment.deferred.w0.troopCount,enlistment.success.w0.troopCount],[355,300,355]);
// 05,06: no scope intersection, and pre-vs-post reservation balance.
const plan=[1200,900,1000].map(rate=>round(50*8*rate,1000));eq(plan,[480,360,400]);
const stock=150,reserved=round(125*1100,1000),available=stock-reserved;
const checks={stock,reserved,available,before:reserved<=stock,after:reserved<=available};eq([reserved,available,checks.before,checks.after],[138,12,true,false]);
// 07,08: public observables for two worlds, private proof vs declassified responsibility.
function view(actor,requirePublication,published){
  const scores={E:90,F:90};if(!requirePublication||published)scores[actor]-=Math.min(25,50,scores[actor]);
  return {loss:30,scores};
}
const privacy=[false,true].map(gate=>['E','F'].map(actor=>view(actor,gate,false)));
assert.notDeepEqual(...privacy[0]);eq(...privacy[1]);assert.notDeepEqual(view('E',true,true),view('F',true,true));
const awardView=(source,alias)=>({merit:10,ref:alias?'public:1':source});
eq(awardView('private:a',true),awardView('private:b',true));assert.notDeepEqual(awardView('private:a',false),awardView('private:b',false));
// 09: siege attrition without a corresponding Battle. No automatic CityTaken.
const deserted=round(100*40,1000),morale=Math.max(0,6-6);
const rout=[false,true].map(handle=>{const routed=handle&&morale===0?100-deserted:0;return {deserted,morale,routed,stillListed:100-deserted-routed};});
eq(rout.map(x=>x.stillListed),[96,0]);
// Independent rounding witnesses, one recipient group, no attack bonuses or target cap.
function grouped(count,size){
  assert(count%size===0);const squads=count/size;
  return {count,size,squads,food:squads*ceil(size*30,1000),deserted:squads*round(size*40,1000),damage:squads*round(size*100,1000)};
}
const splits=[100,50,25,20,10,5,4,1].map(size=>grouped(100,size));
eq(splits.map(x=>x.deserted),[4,4,4,5,0,0,0,0]);
eq(splits.map(x=>x.food),[3,4,4,5,10,20,25,100]);
eq(splits.map(x=>x.damage),[10,10,12,10,10,20,0,0]);
const twoWay={pairs:0,foodChanged:0,attritionChanged:0,damageChanged:0};
for(let n=2;n<=200;n++)for(let a=1;2*a<=n;a++){
  const b=n-a;twoWay.pairs++;
  twoWay.foodChanged+=Number(ceil(30*a,1000)+ceil(30*b,1000)!==ceil(30*n,1000));
  twoWay.attritionChanged+=Number(round(40*a,1000)+round(40*b,1000)!==round(40*n,1000));
  twoWay.damageChanged+=Number(round(100*a,1000)+round(100*b,1000)!==round(100*n,1000));
}
assert.equal(twoWay.pairs,10000);
console.log(JSON.stringify({byUnit,byForce,monthCarry,enlistment,priority,plan,checks,privacy,rout,splits,twoWay},null,2));
