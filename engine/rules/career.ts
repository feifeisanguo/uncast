import type {Action,Context,Frame,Result} from '../../protocol/domain.ts';
import type {Seat} from '../../protocol/model.ts';
import {compare} from '../core/canonical.ts';
import {householdHeirs} from './household.ts';
import type {LifeState} from './life.ts';

type Person=LifeState['lives'][number];
type CreateLife=(seat:Seat)=>Person;
type Job='work'|'trade'|'drill'|'govern';
type Change='move'|'join'|'resign'|'promote'|'found';
type Option={operation:Job|Change|'befriend';targetId?:string;name:string;hint:string;cost:number};
export type CareerState={
  seatId:string;employer:string|null;friends:string[];merit:number;charter:boolean;
  jobs:Job[];petition:{operation:Change;target:string}|null;lastWeek:number;lastClose:number;
  log:{week:number;text:string}[];
};
const neutral='neutral';
const title=(a:Seat)=>a.role==='ruler'?'主公':a.role==='governor'?'太守':a.role==='general'?'部将':'在野';
const initial=(seatId:string,employer:string|null):CareerState=>({seatId,employer,friends:[],merit:0,charter:false,
  jobs:[],petition:null,lastWeek:-1,lastClose:-1,log:[]});

export function initializeCareer(s:LifeState,w:Frame):void {
  const seats=w.seats.filter(a=>/^p\d+$/.test(a.id)&&a.controller==='human'&&a.role!=='ruler');
  if(!seats.length)return;
  const a=seats[0]!,post=s.era?.commanders.find(c=>c.personId===a.characterId);
  if(!s.era||s.career||w.seats.filter(x=>x.controller==='human').length!==1||a.id!==`p${a.characterId}`||
     !a.cityId||!s.lives.some(l=>l.id===a.characterId)||a.role!==(post?'general':undefined)||
     (post?!w.units.some(u=>u.id===post.unitId&&u.cityId===a.cityId&&u.ownerId===a.factionId):a.factionId!==neutral))
    throw Error('INVALID_CAREER_SEAT');
  s.career=initial(a.id,post?a.factionId:null);
}

// A roleless seat must never receive legacy implicit authority over neutral cities.
function personalSeat(a:Seat){a.factionId=`@career:${a.id}`;}
function note(c:CareerState,week:number,text:string){c.log=[...c.log.slice(-11),{week,text}];}
function person(s:LifeState,a:Seat){return s.lives.find(p=>p.id===a.characterId);}
function bound(s:LifeState,w:Frame,a:Seat){
  return s.career?.seatId===a.id&&a.controller==='human'&&a.weeklyActionLimit>0&&w.seats.some(x=>
    x.id===a.id&&x.characterId===a.characterId&&x.cityId===a.cityId&&x.factionId===a.factionId&&
    x.controller===a.controller&&x.role===a.role&&x.weeklyActionLimit===a.weeklyActionLimit);
}
function neighbors(w:Frame,id:string){
  return [...new Set(w.roads.filter(r=>r.open&&r.cost===1&&(r.from===id||r.to===id))
    .map(r=>r.from===id?r.to:r.from))].sort(compare);
}
function available(s:LifeState,w:Frame){
  const e=s.era!;
  const used=new Set([...w.seats.map(a=>a.characterId),...e.commanders.map(c=>c.personId),...e.ministers??[],
    ...e.records.map(r=>r.personId),...s.appointments.map(a=>a.characterId),...s.lives.map(l=>l.id)]);
  const names=new Set(e.pool.filter(p=>used.has(p.id)).map(p=>p.name));
  return e.pool.filter(p=>p.entry<=e.year&&!names.has(p.name));
}
function options(s:LifeState,w:Frame,a:Seat,l:Person,week:number){
  const c=s.career!,rows:Option[]=[];
  if(a.role==='ruler'||!a.cityId||c.lastWeek>=week||c.petition||l.deathEventId||l.suspended||
     s.appointments.some(x=>x.characterId===l.id))return rows;
  const city=w.cities.find(x=>x.id===a.cityId);
  if(!city)return rows;
  function offer(operation:Option['operation'],name:string,hint:string,cost=0,targetId?:string){
    if(l.gold>=cost)rows.push({operation,name,hint,cost,...(targetId?{targetId}:{})});
  }
  offer('work','帮工','月末修整街市，商业 +1、工钱 12 金、声望 +1。');
  offer('trade','经营商铺','投入 8 金。月末商业 +3、收入 28 金、声望 +2。',8);
  const friend=available(s,w).find(p=>!c.friends.includes(p.id));
  if(friend)offer('befriend',`结交${friend.name}`,'花费 8 金，结为知交，声望 +2。',8,friend.id);
  if(!a.role){
    for(const id of neighbors(w,city.id)){
      // A penniless survivor must be able to leave a contested posting.
      const fare=Math.min(4,l.gold);
      offer('move','迁居',`路费 ${fare} 金。月末道路仍通才能抵达。`,fare,id);
    }
    if(l.fame>=2&&c.friends.length)offer('join',city.ownerId===neutral?'投效地方守军':'投效本地势力','月末赴任部将，只能在驻地协训守军。');
  }else{
    offer('resign','辞官','月末交还职务与兵权，保留私财、知交和声望。');
    if(a.role==='general'){
      offer('drill','协训守军','月末本城守军士气 +3，俸金 16、声望 +2、功绩 +1。');
      if(c.merit>=2&&l.fame>=4)offer('promote','请任太守','月末核准后可治安民、争取地方拥戴。');
    }else if(a.role==='governor'){
      offer('govern','巡察安民','月末治安 +3，俸金 20、声望 +2、功绩 +1。地方守军辖地可获拥戴。');
      if(c.employer===neutral&&c.charter&&c.merit>=3&&l.fame>=10&&c.friends.length>=2)
        offer('found','拥众自立','耗私金 60，月末复核本城、驻军与军情，受围或失守则作废。',60);
    }
  }
  return rows;
}

export function careerView(s:LifeState,world:Frame,seat:Seat){
  const c=s.career,l=person(s,seat),e=s.era;
  if(!e||!c||!l||!seat.cityId||!bound(s,world,seat))return;
  const name=(id:string)=>e.pool.find(p=>p.id===id)!.name;
  return {name:name(l.id),role:title(seat),city:seat.cityId,ruling:seat.role==='ruler',employer:c.employer,
    gold:l.gold,fame:l.fame,merit:c.merit,charter:c.charter,friends:c.friends.map(name),log:c.log.map(x=>({...x})),
    actions:options(s,world,seat,l,world.weekIndex).map(({cost,...o})=>o)};
}
export type CareerView=NonNullable<ReturnType<typeof careerView>>;

function issue(s:LifeState,ctx:Context,i:Action,out:Result<LifeState>){
  const {actor:a,world:w,weekIndex:week}=ctx,c=s.career;
  if(!s.era||!a||!c||i.domain!=='life'||i.action!=='career'||ctx.phase!=='W0'||week!==i.weekIndex||
    i.seatId!==a.id||!bound(s,w,a))return 'outOfScope';
  const l=person(s,a);
  const choice=l&&options(s,w,a,l,week).find(x=>x.operation===i.args.operation&&x.targetId===i.args.targetId);
  if(!choice||!l)return 'unavailable';
  const {operation,cost,targetId}=choice,next={...c,lastWeek:week};
  const owner={...l,gold:l.gold-cost};
  if(operation==='befriend'){
    next.friends=[...c.friends,targetId!];owner.fame+=2;
  }else if(operation==='drill'||operation==='govern'||operation==='work'||operation==='trade')next.jobs=[...c.jobs,operation];
  else next.petition={operation,target:targetId??a.cityId!};
  note(next,week,`${choice.name}${cost?` · 支出 ${cost} 金`:''}${operation==='befriend'?'':' · 待月末核定'}`);
  s.career=next;s.lives=s.lives.with(s.lives.indexOf(l),owner);
  if(cost){
    out.delta={...out.delta,gold:(out.delta?.gold??0)-cost};
    out.events.push({ledger:'material',kind:'privateSpent',data:{characterId:l.id,amount:cost,purpose:operation}});
  }
  out.events.push({ledger:'authority',kind:'careerOrdered',data:{seatId:a.id,characterId:l.id,operation,intentId:i.intentId}});
}

function stable(w:Frame,id:string,owner:string){
  return w.controls.some(x=>x.cityId===id&&x.legalOwnerId===owner&&x.administrationId===owner&&x.militaryControlId===owner);
}
function release(s:LifeState,a:Seat,c:CareerState,l:Person){
  const e=s.era!;
  s.era={...e,commanders:e.commanders.map(x=>x.personId===l.id?{...x,personId:null}:x)};
  c.employer=null;c.merit=0;c.charter=false;
  delete a.role;personalSeat(a);a.weeklyActionLimit=2;l.independent=true;
}
function succeed(s:LifeState,ctx:Context,a:Seat,l:Person,out:Result<LifeState>,create?:CreateLife){
  const {world:w,weekIndex:week}=ctx,prior=s.career!,e=s.era!;
  const pool=available(s,w);
  const excluded=new Set(e.pool.filter(p=>p.end===e.year).map(p=>p.id));
  const nominee=householdHeirs(s,w,week,excluded).get(a.id);
  const next=pool.find(p=>p.id===nominee)??pool.find(p=>p.end>e.year&&prior.friends.includes(p.id))??
    pool.find(p=>p.end>e.year)??pool[0];
  if(!next)return;
  const c=s.career={...initial(a.id,null),log:prior.log,lastClose:week};
  a.characterId=next.id;a.politics=next.politics;
  if(a.role!=='ruler'){delete a.role;personalSeat(a);a.weeklyActionLimit=2;}
  if(!create)throw Error('MISSING_CAREER_LIFE_FACTORY');
  const heir=create(a);
  heir.independent=!a.role;
  if(a.role==='ruler')heir.foundedId=a.id;
  if(next.ambition){heir.ambition={...next.ambition};heir.goalId='aspiration';}
  s.lives=[...s.lives,heir];
  s.era={...e,records:e.records.map(r=>r.personId===l.id&&!r.successorId?{...r,successorId:next.id}:r)};
  note(c,week,`${e.pool.find(p=>p.id===l.id)!.name}身故，改由${next.name}以${title(a)}身份续行。`);
  out.events.push({ledger:'authority',kind:'participationChanged',data:{seatId:a.id,previousId:l.id,characterId:next.id,mode:'succeed',weekIndex:week}});
}

function close(s:LifeState,ctx:Context,a:Seat,row:Person,out:Result<LifeState>,create?:CreateLife){
  const {world:w,weekIndex:week}=ctx;
  const c=s.career={...s.career!,lastClose:week};
  const wallet=w.remaining.find(r=>r.seatId===a.id);
  if(wallet)wallet.points=0;
  const l={...row};s.lives=s.lives.with(s.lives.indexOf(row),l);
  const {jobs,petition}=c;c.jobs=[];c.petition=null;
  if(a.role==='ruler'){
    const home=w.cities.find(x=>x.ownerId===a.id&&x.id===x.capitalId)??w.cities.find(x=>x.ownerId===a.id);
    if(home)a.cityId=l.cityId=home.id;
    else {release(s,a,c,l);note(c,week,'势力覆亡，解甲归野。');}
  }
  if(l.deathEventId){succeed(s,ctx,a,l,out,create);return;}
  if(a.role==='ruler'||l.suspended)return;
  const city=w.cities.find(x=>x.id===a.cityId)!;
  const troops=w.units.filter(u=>u.cityId===city.id&&u.troopCount>0);
  const guard=troops.find(u=>u.ownerId===city.ownerId);
  const peaceful=stable(w,city.id,city.ownerId)&&!ctx.besiegedIds.includes(city.id)&&
    !troops.some(u=>ctx.lockedIds.includes(u.id)||u.ownerId!==city.ownerId);
  const local=peaceful&&!!guard&&troops.length===1;
  const post=s.era!.commanders.find(x=>x.personId===l.id);
  if(a.role&&(city.ownerId!==c.employer||!guard||post&&!troops.some(u=>u.id===post.unitId&&u.ownerId===city.ownerId))){
    release(s,a,c,l);note(c,week,'驻地易主或守军离散，复归在野。');return;
  }
  if(!local)c.charter=false;
  for(const job of jobs){
    const wage={work:12,trade:28,drill:16,govern:20}[job];
    if(!peaceful||city.gold<wage||job==='drill'&&(!local||a.role!=='general')||job==='govern'&&a.role!=='governor'){
      note(c,week,'差事未成，未领工钱。');continue;
    }
    if(job==='drill'){
      const index=w.units.findIndex(u=>u.id===guard!.id),u=w.units[index]!;
      w.units[index]={...u,morale:Math.min(100,u.morale+3)};c.merit++;
    }else if(job==='govern'){
      city.citySecurity=Math.min(100,city.citySecurity+3);c.merit++;c.charter=!!local&&city.ownerId===neutral;
    }else city.commerce=Math.min(100,city.commerce+(job==='work'?1:3));
    city.gold-=wage;l.gold+=wage;l.fame+=job==='work'?1:2;
    note(c,week,`差事办妥 · 收入 ${wage} 金`);
    out.events.push({ledger:'material',kind:'careerPaid',data:{cityId:city.id,characterId:l.id,amount:wage,job}});
  }
  if(!petition)return;
  const {operation,target}=petition;
  if(operation==='resign')release(s,a,c,l);
  else if(operation==='move'&&neighbors(w,city.id).includes(target)&&!ctx.besiegedIds.includes(target))a.cityId=l.cityId=target;
  else if(operation==='join'&&local&&!a.role){
    c.employer=a.factionId=city.ownerId;a.role='general';l.independent=false;
  }else if(operation==='promote'&&local&&a.role==='general'&&!w.seats.some(x=>x.cityId===city.id&&x.role==='governor')){
    a.role='governor';a.weeklyActionLimit=3;
  }else if(operation==='found'&&a.role==='governor'&&c.charter&&local&&city.ownerId===neutral&&guard&&
      !w.cities.some(x=>x.ownerId===a.id)&&!w.units.some(u=>u.ownerId===a.id&&u.troopCount)){
    const control=w.controls.find(x=>x.cityId===city.id)!;
    control.legalOwnerId=control.administrationId=control.militaryControlId=city.ownerId=a.id;
    city.capitalId=city.id;
    const rest=w.cities.filter(x=>x.ownerId===neutral&&x.capitalId===city.id);
    for(const other of rest)other.capitalId=rest[0]!.id;
    w.units[w.units.indexOf(guard)]={...guard,ownerId:a.id};
    s.era={...s.era!,commanders:s.era!.commanders.map(x=>x.unitId===guard.id?{...x,personId:l.id}:x)};
    l.independent=false;l.foundedId=a.id;c.employer=null;c.charter=false;
    s.appointments=[...s.appointments,{characterId:l.id,factionId:a.id,cityId:city.id,role:'ruler',weekIndex:week+1}];
    note(c,week,'守军归附，自立一方。下周启用主公职权。');
    out.events.push({ledger:'authority',kind:'controlSettled',data:{...control}},
      {ledger:'authority',kind:'factionFounded',data:{cityId:city.id,characterId:l.id,factionId:a.id,weekIndex:week}});
    return;
  }else {note(c,week,'局势有变，本月申请未获准。');return;}
  note(c,week,operation==='move'?'已抵新居。':`现为${title(a)}。`);
}
export function careerStep(s:LifeState,ctx:Context,i:Action|null,out:Result<LifeState>,create?:CreateLife):string|undefined {
  if(i)return issue(s,ctx,i,out);
  const c=s.career;
  if(!s.era||!c)return;
  const a=ctx.world.seats.find(x=>x.id===c.seatId);
  if(!a)return;
  if(ctx.phase==='M0'&&!a.role)personalSeat(a);
  if(ctx.phase!=='C1'||c.lastClose>=ctx.weekIndex)return;
  const l=person(s,a);
  if(l)close(s,ctx,a,l,out,create);
}
