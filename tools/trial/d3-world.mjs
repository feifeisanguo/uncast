// Draft 3 autonomous strategic sandbox. Not the tactical resolver. No random calls or IO.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const div=(a,b)=>{assert(Number.isSafeInteger(a)&&a>=0&&b>0);return Number(BigInt(a)/BigInt(b));};
const ceil=(a,b)=>div(a+b-1,b),round=(a,b)=>div(2*a+b,2*b),sum=xs=>xs.reduce((a,b)=>a+b,0);
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const top=(rows)=>rows.sort((a,b)=>b.score-a.score||a.id-b.id)[0];
const ring=i=>[(i+11)%12,(i+1)%12];
const factionIds=[0,1,2];
const profiles=[{name:'expansion',risk:76,reserve:4},{name:'steward',risk:108,reserve:9},{name:'watchful',risk:92,reserve:6}];
const seasons=[12,36,60,120,240];
const makeStats=()=>Object.fromEntries('attacks repulsed withdrawals wins shipments delivered shortWeeks raised retirements appointments investigations dismissals censures petitions thefts detected peaceOffers truces combatDead wars'.split(' ').map(k=>[k,0]));
const pairKey=(a,b)=>[Math.min(a,b),Math.max(a,b)].join('/');
const size=c=>c.n;
const bill=n=>ceil(n*30,1000);
function simulate({rotation=0,cautious=true,gate=true,inspect=true,reverse=false,trace=false}={}){
  const factions=factionIds.map(id=>({id,...profiles[(id+rotation)%3],stats:makeStats(),quota:6,privateGold:0}));
  // Each city has a permanent local pool of six characters, two candidates plus four specialists.
  const people=Array.from({length:72},(_,id)=>({id,home:div(id,6),role:id%6,skill:55+(id*17+div(id,6)*11)%43,
    ambition:10+(id*29+div(id,6)*9)%87,merit:0,bannedUntil:0}));
  const cities=Array.from({length:12},(_,id)=>({id,zone:div(id,3),owner:div(id,4),residents:50000,
    n:[900,1400,1150,680,1020,1120,1300,710,1060,1240,1200,800][id],farm:[8,24,17,6,9,26,18,6,8,24,20,7][id],
    gold:480,grain:160,commerce:14+id%4,officer:null,alienation:0,morale:72,letters:0,raid:0,loss:0,reported:0,
    wounded:0,routed:0,unpaid:0,priorShort:false}));
  const roster=c=>people.slice(c.id*6,c.id*6+6);
  const owned=f=>cities.filter(c=>c.owner===f);
  const fronts=c=>ring(c.id).map(i=>cities[i]).filter(o=>o.owner!==c.owner);
  const pairs=new Map([[0,1],[0,2],[1,2]].map(([a,b])=>[pairKey(a,b),{a,b,war:false,wear:0,until:0}]));
  const stats=f=>factions[f].stats;
  let cargo=[],dead=0,recruited=0,retired=0,grainSource=sum(cities.map(c=>c.grain)),eaten=0,wealth=5760,spent=0;
  const headcount=sum(cities.map(c=>c.residents+c.n));
  const events=[],frames=[],snapshots=[];
  let activeMonth=0,lastAttackMonth=0;
  const log=(kind,data)=>events.push({month:activeMonth,kind,...data});
  function audit(){
    for(const c of cities)for(const k of ['n','gold','grain','residents','letters','wounded','routed','morale'])assert(Number.isSafeInteger(c[k])&&c[k]>=0,`${c.id} ${k}`);
    assert.equal(headcount,dead+sum(cities.map(c=>c.n+c.residents+c.routed+c.wounded)));
    assert.equal(wealth,spent+sum(cities.map(c=>c.gold))+sum(factions.map(f=>f.privateGold)));
    assert.equal(grainSource,eaten+sum(cities.map(c=>c.grain))+sum(cargo.map(x=>x.amount)));
  }
  // Officers and service decide from local financial records, not from a hidden 'thief' flag.
  function administration(c,m){
    const f=factions[c.owner], [p,q,auditor,merchant,commander,advocate]=roster(c);
    const frontier=fronts(c).length>0;
    if(m%3===0)c.letters=3;
    if(c.officer===null&&f.quota>0){
      const best=top([p,q].filter(a=>a.bannedUntil<=m).map(a=>({id:a.id,score:a.skill+a.merit+(frontier?div(a.ambition,4):0)})));
      if(best){c.officer=best.id;f.quota--;f.stats.appointments++;log('appoint',{city:c.id,person:best.id});}
    }
    if(c.officer!==null){
      const officer=people[c.officer];
      const divert=officer.ambition>65&&c.gold>=40&&officer.merit<6;
      if(divert){c.gold-=12;f.privateGold+=12;c.loss+=12;f.stats.thefts++;}
      const discrepancy=c.loss-c.reported;
      if(inspect&&discrepancy*auditor.skill>=1800&&c.letters>0){
        c.letters--;f.stats.investigations++;c.reported=c.loss;f.stats.detected+=discrepancy;
        if(advocate.skill+div(discrepancy,2)>officer.skill){
          f.stats.petitions++;officer.merit-=4;
          if(discrepancy>=30&&f.quota>0){officer.bannedUntil=m+12;c.officer=null;f.stats.dismissals++;f.quota--;log('dismiss',{city:c.id,person:officer.id,discrepancy});}
          else f.stats.censures++;
        }
      }
    }
    // One order per month, pre-reserve then verify at opening. Forecast uses last visible grain and local farm.
    const target=frontier?1200+4*commander.skill:450;
    const budget=cautious?Math.min(div((c.grain+8*c.farm)*1000,30*(4+f.reserve)),div(c.gold*1000,120)):3000;
    const desired=Math.min(target,budget);
    const recruit=Math.max(0,Math.min(desired-c.n,c.gold-60,div(c.residents*80,50000)));
    const order=c.officer!==null&&c.letters>0?recruit:0;
    if(order&&c.gold>=order&&c.residents>=order){
      c.morale=round(c.morale*c.n+60*order,c.n+order);c.n+=order;c.residents-=order;c.gold-=order;spent+=order;
      c.letters--;recruited+=order;f.stats.raised+=order;
    }else if(!frontier&&c.n>target+100){const release=Math.min(80,c.n-target);c.n-=release;c.residents+=release;retired+=release;f.stats.retirements+=release;}
    // Supply intent: an officer can help a distressed adjacent ally; no teleport across hostile cities.
    const dest=top(ring(c.id).map(i=>cities[i]).filter(d=>d.owner===c.owner).map(d=>({id:d.id,score:bill(d.n)*f.reserve-d.grain})));
    const amount=dest?Math.min(merchant.skill,dest.score,c.grain-f.reserve*bill(c.n)):0;
    if(amount>0&&c.letters>0){c.letters--;c.grain-=amount;cargo.push({from:c.id,to:dest.id,owner:c.owner,eta:4*m+1,amount});f.stats.shipments++;}
  }
  function candidates(f,m){
    const options=[];
    for(const c of owned(f.id))for(const target of fronts(c)){
      const relation=pairs.get(pairKey(f.id,target.owner));
      if(m<relation.until||c.n<400||c.morale<50||f.quota<1)continue;
      // Only enemy strength buckets are visible. Actual resolution consumes true units later.
      const estimate=200*ceil(target.n,200);
      if(gate&&c.grain<bill(c.n)*f.reserve)continue;
      const lead=roster(c)[4];
      const score=100*c.n-f.risk*estimate-10000+50*lead.skill-2000*relation.wear;
      if(score>0)options.push({id:12*c.id+target.id,source:c.id,target:target.id,enemy:target.owner,faction:f.id,score});
    }
    return top(options);
  }
  function campaigns(m){
    const intentions=(reverse?[...factions].reverse():factions).map(f=>candidates(f,m)).filter(Boolean);
    const accepted=[],busy=new Set(),zones=new Set();
    for(const i of intentions.sort((a,b)=>b.score-a.score||a.id-b.id)){
      const zone=cities[i.target].zone;
      if(zones.has(zone)||busy.has(i.source)||busy.has(i.target))continue;
      zones.add(zone);
      busy.add(i.source);busy.add(i.target);accepted.push(i);
      const t=pairs.get(pairKey(i.faction,i.enemy));
      if(!t.war){t.war=true;stats(i.faction).wars++;log('declare',{by:i.faction,against:i.enemy});}
      stats(i.faction).attacks++;factions[i.faction].quota--;
    }
    return accepted;
  }
  function loss(c,n){
    n=Math.min(c.n,n);const killed=round(n*300,1000);dead+=killed;stats(c.owner).combatDead+=killed;c.wounded+=n-killed;c.n-=n;
  }
  function engage(i){
    const a=cities[i.source],b=cities[i.target],lead=roster(a)[4];
    if(i.withdraw||i.victory)return;
    if(a.n<300||a.morale<=32||a.priorShort||a.n*100<75*200*ceil(b.n,200)){i.withdraw=true;stats(a.owner).withdrawals++;return;}
    // Strategic proxy: fixed-location simultaneous exchange; NOT a second shipping battle engine.
    const attack=round(a.n*(90+div(lead.skill,4)),1000),defend=round(b.n*90,1000);
    loss(a,defend);loss(b,attack);a.morale=Math.max(0,a.morale-3);b.morale=Math.max(0,b.morale-4);
    if(b.n===0&&a.n>300){i.victory=true;lead.merit+=2;}
  }
  function weekly(c,w,engaged){
    if(!w&&c.wounded+c.routed>0&&!engaged&&c.gold>=5&&c.officer!==null){
      const heal=Math.min(30,c.wounded),rally=Math.min(20,c.routed),back=heal+rally;
      c.wounded-=heal;c.routed-=rally;c.morale=round(c.n*c.morale+back*45,c.n+back);c.n+=back;c.gold-=5;spent+=5;
    }
    const food=c.farm*2,income=c.commerce*2;c.grain+=food;grainSource+=food;c.gold+=income;wealth+=income;
    const need=bill(c.n),paid=Math.min(need,c.grain);c.grain-=paid;eaten+=paid;c.priorShort=paid<need;
    const pay=ceil(c.n*18,1000),cash=Math.min(c.gold,pay);spent+=cash;c.gold-=cash;c.unpaid+=pay-cash;
    if(c.priorShort){c.morale=Math.max(0,c.morale-6);stats(c.owner).shortWeeks++;}
    else if(!engaged&&c.officer!==null&&cash===pay)c.morale=Math.min(85,c.morale+3);
    if(c.n>0&&!c.morale){c.routed+=c.n;c.n=0;}
  }
  function closeMonth(orders,m){
    for(const i of orders){
      const a=cities[i.source],b=cities[i.target];
      if(!i.victory||a.n<=300||!a.morale||b.n){stats(b.owner).repulsed++;continue;}
      // Trial forbids internally stranded forces: return old personnel pools to a surviving allied city.
      const fallback=owned(b.owner).filter(c=>c.id!==b.id).sort((x,y)=>x.id-y.id)[0];
      if(!fallback){stats(b.owner).repulsed++;continue;} // protected last city, no elimination in this fixture
      fallback.wounded+=b.wounded;fallback.routed+=b.routed;b.wounded=0;b.routed=0;
      const moved=div(a.n,3);a.n-=moved;b.n+=moved;b.morale=a.morale;b.owner=a.owner;b.officer=null;b.alienation=30;
      b.loss=0;b.reported=0;stats(a.owner).wins++;log('capture',{city:b.id,zone:b.zone,by:a.owner});
    }
    for(const s of pairs.values())if(s.war){
      s.wear++;const requests=[s.a,s.b].map(id=>{
        const all=owned(id),want=s.wear>=2+div(120-factions[id].risk,10)||sum(all.map(c=>Number(c.priorShort)))>0;
        if(want)stats(id).peaceOffers++;return want;
      });
      if(requests.every(Boolean)){
        for(const id of [s.a,s.b])stats(id).truces++;
        s.war=false;s.wear=0;s.until=m+4;log('truce',{a:s.a,b:s.b});
      }
    }
    for(const c of cities){
      const officer=people[c.officer];if(c.officer!==null&&c.grain>=bill(c.n)*6)officer.merit=Math.min(8,officer.merit+1);
      c.alienation=Math.min(100,Math.max(0,c.alienation+(c.officer===null?3:0)+(c.priorShort?2:0)));
    }
  }
  for(let m=0;m<240;m++){
    activeMonth=m+1;if(m%3===0)for(const f of factions)f.quota=6;
    for(const c of cities)administration(c,m);
    const orders=campaigns(m);if(orders.length)lastAttackMonth=m+1;
    for(let w=0;w<4;w++){
      const now=m*4+w;
      for(const lot of cargo.filter(x=>x.eta===now)){const d=cities[lot.to];assert.equal(d.owner,lot.owner);d.grain+=lot.amount;stats(lot.owner).delivered+=lot.amount;}
      cargo=cargo.filter(x=>x.eta>now);
      for(const c of cities)weekly(c,w,orders.some(i=>i.source===c.id||i.target===c.id));
      for(const i of orders)engage(i);
      for(const c of cities)if(!c.morale&&c.n){c.routed+=c.n;c.n=0;}
      audit();
    }
    closeMonth(orders,m);audit();
    const frame={month:m+1,owners:cities.map(c=>c.owner),troops:cities.map(size),orders:orders.map(i=>i.id),wealth,dead};frames.push(hash({frame,cities,people,factions,pairs:[...pairs.values()],cargo}));
    if(seasons.includes(m+1))snapshots.push({month:m+1,factions:factions.map(f=>({id:f.id,profile:f.name,cities:owned(f.id).length,troops:sum(owned(f.id).map(size)),...f.stats}))});
  }
  const captures=events.filter(e=>e.kind==='capture');
  const repeatWithinQuarter=captures.filter((e,i)=>captures.slice(0,i).some(o=>o.city===e.city&&e.month-o.month<=3)).length;
  return {rotation,cautious,gate,inspect,repeatWithinQuarter,lastAttackMonth,headcount,dead,recruited,retired,summary:snapshots.at(-1).factions,snapshots,events:trace?events:events.slice(0,12),eventCount:events.length,hash:hash(frames),frames};
}
const worlds=[];
for(const options of [{},{cautious:false},{gate:false},{gate:false,cautious:false},{inspect:false}])for(const rotation of factionIds){
  const w=simulate({...options,rotation,trace:process.argv.includes('--trace')});
  const check=simulate({...options,rotation,reverse:true});assert.deepEqual(w.frames,check.frames);
  assert.equal(w.summary.length,3);assert.equal(sum(w.summary.map(f=>f.cities)),12);worlds.push(w);
}
const totals=worlds.map(w=>{const stat=k=>sum(w.summary.map(f=>f[k]));return {rotation:w.rotation,adaptive:w.cautious,gate:w.gate,inspect:w.inspect,last:w.lastAttackMonth,repeat:w.repeatWithinQuarter,cities:w.summary.map(f=>f.cities),attacks:stat('attacks'),withdrawals:stat('withdrawals'),takes:stat('wins'),wars:stat('wars'),truces:div(stat('truces'),2),shortWeeks:stat('shortWeeks'),appointments:stat('appointments'),shipments:stat('shipments'),investigations:stat('investigations'),dismissals:stat('dismissals'),raised:w.recruited,dead:w.dead};});
assert(totals.some(x=>x.takes&&x.truces&&x.withdrawals));assert(totals.some(x=>x.dismissals));
assert(totals.filter(x=>!x.inspect).every(x=>!x.investigations&&!x.dismissals));
console.log(JSON.stringify({actors:72,zones:4,months:240,totals,worlds:worlds.map(({frames,...w})=>w)},null,2));
