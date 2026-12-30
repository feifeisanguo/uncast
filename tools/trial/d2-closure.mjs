// Independent Draft 2 executable examples, not a Markdown interpreter or a general engine.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const baseline=JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL('./forks.mjs',import.meta.url))],{encoding:'utf8'}));
const eq=assert.deepEqual, sum=xs=>xs.reduce((a,b)=>a+b,0);
const div=(a,b)=>Number(BigInt(a)/BigInt(b)), ceil=(a,b)=>div(a+b-1,b), half=(a,b)=>div(2*a+b,2*b);
const cmp=(a,b)=>a<b?-1:a>b?1:0;
function apportion(total,rows){
  const n=sum(rows.map(r=>r.n));assert(n>0);
  const portions=rows.map(({n:size,id})=>({id,value:div(total*size,n),residue:total*size%n}));
  let extra=total-sum(portions.map(x=>x.value));
  for(const p of portions.sort((a,b)=>b.residue-a.residue||cmp(a.id,b.id)))if(extra>0){p.value++;extra--;}
  eq(extra,0);return Object.fromEntries(portions.map(x=>[x.id,x.value]));
}
// One same-priority, same-source, same-rate group; original supply line survives physical splits.
function ration(rows,stock,rate=30){
  const need=ceil(sum(rows.map(x=>x.n))*rate,1000),paid=Math.min(stock,need);
  const shares=[],byForce={};let remaining=paid*1000;
  for(const line of [...new Set(rows.map(r=>r.line))].sort()){
    const parts=rows.filter(x=>x.line===line).sort((a,b)=>cmp(a.id,b.id));
    const due=sum(parts.map(r=>r.n))*rate,issued=Math.min(remaining,due);remaining-=issued;
    const split=apportion(issued,parts);
    for(const p of parts){
      const paidMilli=split[p.id],shortfallMilli=p.n*rate-paidMilli;
      assert(shortfallMilli>=0);shares.push({...p,paidMilli,shortfallMilli,hungry:issued<due});
      byForce[p.force]=(byForce[p.force]??0)+paidMilli;
    }
  }
  eq(paid*1000,remaining+sum(Object.values(byForce)));assert(remaining>=0&&remaining<1000);
  return {need,paid,stock:stock-paid,wasteMilli:remaining,byForce,shares};
}
function losses(shares,siege=true){
  const exposed=shares.filter(x=>x.hungry&&siege),people=sum(exposed.map(x=>x.n));
  const allocations=people?apportion(half(people*40,1000),exposed):{};
  const deserted=sum(Object.values(allocations));
  return {deserted,allocations,cityMoraleLoss:people?2:0};
}
function attrition(n,morale,hungry,siege,applied=0){
  const deserted=losses([{n,id:'u',hungry}],siege).deserted;
  const extra=Math.max(0,(hungry?6:0)-applied),after=Math.max(0,morale-extra);
  const routed=after===0?n-deserted:0;
  return {deserted,extra,after,routed,active:n-deserted-routed};
}
const units=[{id:'z',force:'A',line:'z',n:100},{id:'a',force:'B',line:'a',n:100}];
const one=ration(units,1,10);eq(one,ration([...units].reverse(),1,10));eq(one.byForce,{A:0,B:1000});
eq(ration(units.map(x=>({...x,force:'A'})),1,10).shares.map(r=>r.shortfallMilli),[0,1000]);
// 02: M4 only records the request, W0 rechecks the frozen authority.
function decoy(order,scope=true){
  const state={planted:0,left:3,seen:new Set()};
  for(const id of order)if(!state.seen.has(id)&&scope&&state.left){state.seen.add(id);state.left--;state.planted++;}
  const afterDecoy=state.left;
  if(state.left>=3)state.left-=3; // atomic subsequent batch
  return [state.planted,afterDecoy,state.left];
}
eq(decoy(['x','x']),[1,2,2]);eq(decoy(['x'],false),[0,3,0]); // unrelated valid batch consumes 3
// 03 and 06: lock before transferring, never spend twice.
function wallet(amount){const holds=new Map(),done=new Set();let cash=amount;
  const available=()=>cash-sum([...holds.values()]);
  return {available, reserve(id,n){if(holds.has(id))return n===holds.get(id);if(done.has(id)||n<0||n>available())return false;holds.set(id,n);return true;},
    finish(id,commit){if(!holds.has(id))return false;if(commit)cash-=holds.get(id);holds.delete(id);done.add(id);assert(available()>=0);return true;}};}
const cash=wallet(150);assert(cash.reserve('1',half(125*1100,1000)));eq(cash.available(),12);assert(!cash.reserve('2',13));assert(cash.reserve('2',12));assert(!cash.reserve('3',1));cash.finish('2',false);cash.finish('1',true);assert(!cash.finish('1',true));eq(cash.available(),12);assert(wallet(150).reserve('all',150));
function recruit(locked){const w=wallet(20);let population=50500,troops=300,letters=1;
  assert(w.reserve('o',10));eq([population,troops,w.available(),letters],[50500,300,10,1]);
  for(let i=0;i<2;i++)if(w.finish('o',!locked)&&!locked){population-=55;troops+=55;letters--;}
  eq(population+troops,50800);return [population,troops,w.available(),letters];}
eq(recruit(true),[50500,300,20,1]);eq(recruit(false),[50445,355,10,0]);
// 04: same rank, same seat, one shared point, no credit from later windows.
function wave(commands){let left=1;const output={};
  for(const c of [...commands].sort((a,b)=>a.sideWave-b.sideWave||a.sequence-b.sequence||cmp(a.id,b.id))){
    if(output[c.id])continue;output[c.id]=left?'manual':'hold';if(left)left--;
  }return output;}
const x={sideWave:1,sequence:2,id:'X'},y={sideWave:2,sequence:1,id:'Y'};
eq(wave([y,x,x]),{X:'manual',Y:'hold'});eq(wave([x,y]),wave([y,x]));eq(wave([x,{...y,sideWave:1}]),{X:'hold',Y:'manual'});
// 05: outgoing governor and incoming master each fail one condition in the gap.
const plan=(last,active)=>half(50*8*([{id:'old',rate:1200},{id:'new',rate:900}].find(x=>last.includes(x.id)&&active.includes(x.id))?.rate??1000),1000);
eq([plan(['old'],['old']),plan(['old'],['new']),plan(['new'],['new'])],[480,400,360]);
// 07/08: private evidence, released by W5/C4, stable public alias with an audit-only mapping.
function exposure(actor,releasePhase,source){
  const applied=new Set(),scores={E:90,F:90};const audit=new Map([['award:1',source]]);
  function close(month){const receipt={responsibilityId:`raid:${actor}`,releasePhase,releaseMonthIndex:0,publicationEligible:!!releasePhase};
    for(const r of [receipt,receipt])if(r.publicationEligible&&month===r.releaseMonthIndex+Number(r.releasePhase==='C4')&&!applied.has(r.responsibilityId)){
      scores[actor]-=25;applied.add(r.responsibilityId);
    }
    return {award:{publicFactId:'award:1',points:10},loss:30,scores:{...scores},...(releasePhase?{notice:actor}:{})};
  }
  const views=[close(0),close(1),close(1)];eq(audit.get('award:1'),source);return views;
}
eq(exposure('E',null,'case:a'),exposure('F',null,'case:b'));eq(exposure('F','C4','a').map(v=>v.scores.F),[90,65,65]);eq(exposure('F','W5','b').map(v=>v.scores.F),[65,65,65]);
// Conditional visibility and 3b2 merit: internal source changes, same authorized reference.
const privateA=exposure('E',null,'secret-E'),privateB=exposure('F',null,'secret-F');
assert(!JSON.stringify(privateA).includes('secret-E'));eq(privateA,privateB);
assert.notDeepEqual(exposure('E','W5','a'),exposure('F','W5','b'));
function terminal(verified){const posted=new Set();let merit=45;for(const id of ['spy1','spy1'])if(verified&&!posted.has(id)){posted.add(id);merit+=8;}return [merit,merit>=50];}
eq(terminal(true),[53,true]);eq(terminal(false),[45,false]);
// 09 and 3 additional findings: no fictional battle, no double morale loss.
eq(attrition(100,6,true,true),{deserted:4,extra:6,after:0,routed:96,active:0});eq([0,5,6,8].map(a=>attrition(100,60,true,true,a).extra),[6,1,0,0]);
function rows(ns){return ns.map((n,i)=>({id:String(i),line:'original',force:'A',n}));}
function fourWeeks(stock,delivery=false,seal=true){let n=100,morale=70;const trace=[];
  for(let week=1;week<=4;week++){
    const siege=week===3;if(delivery&&!(seal&&siege))stock+=3;
    const supply=ration(rows([n]),stock);stock=supply.stock;
    const a=attrition(n,morale,supply.shares[0].hungry,siege);n=a.active;morale=a.after;
    trace.push({week,paid:supply.paid,stock,n,morale,deserted:a.deserted});
  }return trace;
}
const ford={baseline:fourWeeks(0),exact:fourWeeks(9),delivery:fourWeeks(0,true),open:fourWeeks(0,true,false)};
eq(ford.baseline.map(w=>w.morale),[64,58,52,46]);eq(ford.exact.map(w=>w.deserted),[0,0,0,0]);eq(ford.exact[2].stock,0);eq(ford.exact.at(-1).morale,64);eq(ford.delivery.at(-1).n,96);eq(ford.open.at(-1).n,100);
// Same battle/faction/target/pool: exact tenths suffice for neutral 100 permille.
function strike(ns){let carry=0,damage=0;for(const n of ns){const exact=n+carry,hit=Math.max(0,half(exact,10));carry=exact-10*hit;damage+=hit;assert(carry>=-5&&carry<5);}return damage;}
const counts={pairs:0,foodChanged:0,attritionChanged:0,damageChanged:0,partialCases:0,partialAttritionChanged:0};
for(let n=2;n<=200;n++)for(let a=1;2*a<=n;a++){
  const split=rows([a,n-a]),whole=rows([n]);counts.pairs++;
  const lhs=ration(split,0),rhs=ration(whole,0);
  counts.foodChanged+=Number(lhs.need!==rhs.need);
  counts.attritionChanged+=Number(losses(lhs.shares).deserted!==losses(rhs.shares).deserted);
  counts.damageChanged+=Number(strike([a,n-a])!==strike([n]));
  for(let stock=1;stock<rhs.need;stock++){
    const left=ration(split,stock),right=ration(whole,stock);counts.partialCases++;
    eq(left.paid,right.paid);eq(left.stock,right.stock);
    counts.partialAttritionChanged+=Number(losses(left.shares).deserted!==losses(right.shares).deserted);
  }
}
eq(counts.pairs,10000);eq([counts.foodChanged,counts.attritionChanged,counts.damageChanged,counts.partialAttritionChanged],[0,0,0,0]);
const tenths=ration(rows(Array(10).fill(10)),0);eq([tenths.need,losses(tenths.shares).deserted,strike(Array(20).fill(5))],[3,4,10]);
console.log(JSON.stringify({profile:'draft2',baseline:baseline.twoWay,counts,ford,checks:['01','02','03','04','05','06','07','08','09'],food:one},null,2));
