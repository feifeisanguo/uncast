// D3 executable rule witnesses. No application or persistent stores.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const eq=assert.deepEqual, files=['rules','balance','contracts'].flatMap(d=>fs.readdirSync(`docs/${d}`).filter(f=>f.endsWith('.md')).map(f=>`docs/${d}/${f}`));
function typed(arg){const [name,type,...extra]=arg.trim().split(':');return !extra.length&&/^[a-z]\w*$/.test(name)&&!!type&&type.split('|').every(t=>/^[A-Z]\w*(?:\[\d*\])?\??$/.test(t.trim()));}
assert(typed('mode: Train | Rest'));assert(!typed('mode'));assert(!typed('mode: Train |'));
const blocks=new Map();
for(const file of files){
  const text=fs.readFileSync(file,'utf8').replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*\r?$/gm,'');
  for(const body of text.split(/^### /m).slice(1)){
    const id=body.split(' ')[0];assert(!blocks.has(id),id);
    const signature=body.match(/^- 输入：`?(\w+)\(([^)]*)\) -> ([A-Z]\w*)/m);assert(signature,id+' signature');
    for(const arg of signature[2].split(','))assert(typed(arg),id+': '+arg);
    blocks.set(id,body);
  }
}
function requiredStages(block,stages){const line=block.match(/^- 阶段：(.+)$/m)?.[1]??'';for(const k of stages)assert(line.includes(k),'missing '+k);}
const scheduled={'GOV-002':['W5','C3','C5'],'GOV-003':['M4','W1','W0','W5','C3'],'LIFE-003':['C5b','C5c'],'BTL-017':['W0','W2','W5'],'BTL-018':['W0','W2','W5'],'BTL-019':['W4','W5','W0','C2']};
for(const [id,a] of Object.entries(scheduled))requiredStages(blocks.get(id),a);
assert.throws(()=>requiredStages(blocks.get('GOV-002').replaceAll('C3',''),scheduled['GOV-002']),/missing C3/);
const effect=(weeks,execution,path)=>weeks>12?250:Math.min(1000,Math.max(250,Number((BigInt(execution)*BigInt(path)+500n)/1000n)));
const execution=600+400+50+30;eq([execution,effect(4,execution,800),effect(4,1000,800),effect(13,1080,800),1000-100-150-80-50],[1080,864,800,250,620]);
// Neutral city, one eligible unaffiliated actor with a fort, no official occupants.
function town(){let holder=null,epoch=0,preserved=false,request=null,owner=null,seat=null,privateCount=100,army=0,wal=2;
  const state=()=>({holder,epoch,preserved,owner,seat,privateCount,army,wal});
  return {state,occupy(ids){if(owner)return;const contenders=[...new Set(ids)];const next=contenders.length===1?contenders[0]:null;
    if(next!==holder){holder=next;epoch++;preserved=false;request=null;}},
    apply(person){if(!owner&&person===holder&&preserved&&privateCount>=100&&!request&&wal){wal--;request={person,epoch};}},
    close(){if(!holder||owner)return;if(preserved&&request?.epoch===epoch&&request.person===holder&&privateCount>=100){owner='f1';army=privateCount;privateCount=0;holder=null;request=null;preserved=false;}else preserved=true;},
    freeze(){seat=owner;}};
}
const a=town();a.occupy(['p','p']);a.apply('p');eq(a.state().wal,2);a.close();eq(a.state().owner,null);a.apply('p');a.apply('p');eq(a.state().wal,1);a.close();a.close();eq(a.state().seat,null);a.freeze();eq([a.state().seat,a.state().army,a.state().privateCount],['f1',100,0]);
for(const ids of [['p','q'],['q','p']]){const b=town();b.occupy(['p']);b.close();b.apply('p');b.occupy(ids);eq(b.state().holder,null);b.occupy(['p']);b.close();eq([b.state().owner,b.state().privateCount],[null,100]);}
function season({suspended=false,cards=['a','b','c'],defaults=['c'],events=[],retry=false}){
  if(suspended||!cards.length)return {offers:0,draws:0,writes:0};
  const offer={id:'offer',seat:'s',cards};let lock;const seen=new Map();
  for(const e of [...events].sort((x,y)=>x.time-y.time||Number(!!y.timeout)-Number(!!x.timeout)||x.order-y.order)){
    if(lock!==undefined)break;
    if(e.timeout){lock=defaults.find(x=>cards.includes(x))??cards[0];break;}
    if(e.seat!==offer.seat||e.offer!==offer.id||seen.has(e.id))continue;
    seen.set(e.id,e.choice);if(cards.includes(e.choice))lock=e.choice;
  }
  const writes=new Map();if(lock!==undefined){for(const fail of retry?[true,false,false]:[false])if(!fail&&!writes.has(offer.id))writes.set(offer.id,lock);}
  return {offers:1,draws:1,writes:writes.size,choice:writes.get(offer.id)};
}
const message=(choice,time,order)=>({seat:'s',offer:'offer',id:order,choice,time,order});
const timeout={time:10,timeout:true,order:0};
const picked=season({events:[message('x',1,1),{...message('a',2,2),seat:'other'},message('b',3,3),message('a',4,4),timeout],retry:true});
eq(picked,{offers:1,draws:1,writes:1,choice:'b'});eq(season({events:[message('b',10,1),timeout]}).choice,'c');
eq(season({events:[message('x',3,1)]}).writes,0);eq(season({cards:['a','b'],events:[timeout]}).choice,'a');
eq(season({suspended:true}),season({cards:[]}));eq(season({suspended:true}).draws,0);
console.log(JSON.stringify({typedRules:blocks.size,stageChains:Object.keys(scheduled),negativeControl:'missing C3 rejected',governance:864,town:a.state(),picked}));
