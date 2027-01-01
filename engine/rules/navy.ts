import type {Action, Context, Frame, Notice, Params, Result} from '../../protocol/domain.ts';
import type {EraGear} from '../../protocol/era.ts';
import type {Seat} from '../../protocol/model.ts';
import {canonical,compare} from '../core/canonical.ts';
import type {BattleCoefficients} from './battle.ts';
import type {EconomyState} from './economy.ts';
import {navalContact} from './era-combat.ts';
import type {EraWorks} from './era-works.ts';

type Fleet={id:string;factionId:string;issueId:string;gearId:string;city:string;strength:number;
  destination:string|null;blockade:string|null;ordered:number;sailed:number};
type Report={week:number;text:string;city:string;factionId:string};
export type Navy={fleets:Fleet[];reports:Report[];serials:{factionId:string;last:number}[]};
export type NavyChoice={operation:string;fleetId:string;targetId?:string;name:string;hint:string;city:string};
export type NavyView={fleets:{id:string;name:string;city:string;strength:number;food:number;status:string;target?:string}[];
  ports:{city:string;blocked:boolean}[];choices:NavyChoice[];reports:{week:number;text:string}[]};
type Asset='grain'|'gold';
// The economy writer owns reservations, transfers, pricing and its double book.
export interface Dock {
  access:(city:string,unit?:string)=>boolean;
  available:(city:string,asset:Asset)=>number;
  repairPrice:(city:string,base:number)=>number;
  canBuild:(city:string,gear:EraGear)=>boolean;
}
export interface Posting {
  move:(from:string,to:string|null,asset:Asset,n:number)=>void;
  open:(id:string)=>void;
  close:(id:string)=>void;
}
const ration=2,capacity=24,minimum=30;
const wallet=(f:Fleet)=>'navy:'+canonical([f.factionId,f.id]);
const food=(s:EconomyState,f:Fleet)=>s.accounts.find(a=>a.id===wallet(f))!.grain;
const gearOf=(works:EraWorks,f:Fleet)=>works.gear.find(g=>g.kind==='fleet'&&g.id===f.gearId)!;
const owner=(w:Frame,city:string)=>w.cities.find(c=>c.id===city)!.ownerId;
const sortFleet=(a:Fleet,b:Fleet)=>compare(a.factionId,b.factionId)||compare(a.id,b.id);
function water(works:EraWorks,w:Frame,city:string) {
  return works.roads.flatMap(({from,to,kind})=>{
    if(kind!=='water'||from!==city&&to!==city)return [];
    return w.roads?.some(r=>r.open&&(r.from===from&&r.to===to||r.from===to&&r.to===from))?[from===city?to:from]:[];
  }).sort(compare);
}
function blockaders(s:EconomyState,city:string,faction:string) {
  return (s.navy?.fleets??[]).filter(f=>f.city===city&&f.blockade===faction&&f.factionId!==faction&&
    f.strength>=minimum&&food(s,f)>=ration);
}
export function portBlocked(state:unknown,cityId:string,factionId:string):boolean {
  const s=state as EconomyState|undefined;
  return !!s?.works&&!!s.navy&&blockaders(s,cityId,factionId).length>0;
}
function note(n:Navy,week:number,who:{factionId:string;city:string},text:string) {
  const {city,factionId}=who;
  n.reports.push({city,factionId,week,text});
  // One faction's private traffic must not evict another's reports.
  if(n.reports.filter(r=>r.factionId===factionId).length>24)n.reports.splice(n.reports.findIndex(r=>r.factionId===factionId),1);
}
function lift(n:Navy,f:Fleet,week:number) {
  if(!f.blockade)return;
  note(n,week,{city:f.city,factionId:f.blockade},`${f.city} 敌舰撤销封锁。`);
  note(n,week,f,`${f.city} 解除封锁。`);
  f.blockade=null;
}

// Shared by the projection and the W0 writer. An unknown shore is a map
// destination, not a query into its garrison, stock or fleet list.
export function navyView(s:EconomyState,w:Frame,seat:Seat,dock:Dock):NavyView {
  const {factionId}=seat,works=s.works!,navy=s.navy;
  const ports=[...new Set(works.roads.filter(r=>r.kind==='water').flatMap(r=>[r.from,r.to]))].sort(compare)
    .filter(city=>dock.access(city)).map(city=>({city,blocked:portBlocked(s,city,factionId)}));
  const choices:NavyChoice[]=[],fleets:NavyView['fleets']=[];
  const add=(city:string,fleetId:string,operation:string,name:string,hint:string,targetId?:string)=>
    choices.push({city,fleetId,operation,name,hint,...(targetId?{targetId}:{})});
  for(const {city,blocked} of ports){
    for(const u of w.units.filter(u=>u.ownerId===factionId&&u.cityId===city&&u.troopCount&&u.morale&&dock.access(city,u.id))
      .sort((a,b)=>compare(a.id,b.id))){
      if(blocked&&dock.available(city,'gold')>=20)add(city,u.id,'relieve','守军解封','动用本城守军驱散封锁，耗金 20。');
      const issue=works.equipped.find(e=>e.unitId===u.id&&e.factionId===factionId&&works.gear.some(g=>g.id===e.gearId&&g.kind==='fleet'));
      if(issue){
        const gear=works.gear.find(g=>g.id===issue.gearId)!;
        add(city,u.id,'detach',`${gear.name}独立成军`,'从驻军卸下原船，携带至多 24 粮。');
      }else if(!blocked){
        for(const gear of works.gear)if(gear.kind==='fleet'&&dock.canBuild(city,gear)&&dock.available(city,'gold')>=gear.gold)
          add(city,u.id,'build',`建造${gear.name}`,`本城签发独立舰队，耗金 ${gear.gold}，携带至多 24 粮。`,gear.id);
      }
    }
  }
  for(const f of (navy?.fleets??[]).filter(f=>f.factionId===factionId).sort(sortFleet)){
    const {id,city,strength,destination,blockade}=f,local=dock.access(city),own=owner(w,city)===factionId;
    if(!local&&(seat.role!=='ruler'||own))continue;
    const gear=gearOf(works,f),stock=food(s,f),ready=stock>=ration;
    const name=`${gear.name} · ${id}`;
    fleets.push({id,city,strength,food:stock,name,status:destination?'航行':blockade?'封锁':!ready?'缺粮':
      strength<minimum?'重损':local?'驻港':'外海',...(destination?{target:destination}:{})});
    if(destination)continue;
    const order=(op:string,label:string,hint:string,target?:string)=>add(city,id,op,`${name} · ${label}`,hint,target);
    const blocked=portBlocked(s,city,factionId);
    if(local&&!blocked){
      const load=Math.min(capacity-stock,dock.available(city,'grain'));
      if(load>0)order('supply','装粮',`从本城实装 ${load} 粮。`);
      if(stock)order('unload','卸粮',`交付本城 ${stock} 粮，卸空后须再补给。`);
      const site=w.cities.find(c=>c.id===city)!.trainingSite;
      if(strength<100&&site?.region&&site.level>0&&!site.damaged){
        const cost=dock.repairPrice(city,100-strength);
        if(dock.available(city,'gold')>=cost)order('repair','入坞维修',`耗金 ${cost}，恢复 ${100-strength} 耐久。`);
      }
    }
    if(blockade)order('lift','撤封','停止封锁，舰队仍在外海。');
    if(!ready)continue;
    if(!blocked)for(const target of water(works,w,city))order('sail',`驶向 ${target}`,'沿开放水路行进一港，耗粮 2。',target);
    if(!own&&!blockade&&strength>=minimum&&stock>=2*ration&&water(works,w,city).length)
      order('blockade','封锁此港','截断当地水运，每周耗粮 2；断粮或重损撤封。');
  }
  const reports=(navy?.reports??[]).filter(r=>r.factionId===factionId&&(seat.role==='ruler'||dock.access(r.city)))
    .map(({week,text})=>({week,text}));
  return {fleets,ports,choices,reports};
}

export function navalOrder(s:EconomyState,ctx:Context,o:Action,dock:Dock,post:Posting,events:Notice[],
  guard:(unit:string,city:string)=>void,check:(ok:unknown,code:string)=>void):number {
  const {world:w,actor,weekIndex:week}=ctx,{factionId}=actor!,works=s.works!;
  const {operation,fleetId,targetId}=o.args;
  const choice=navyView(s,w,actor!,dock).choices.find(c=>c.operation===operation&&c.fleetId===fleetId&&c.targetId===targetId);
  check(choice&&Object.keys(o.args).length===(targetId===undefined?2:3),'invalidNavalOrder');
  const {city}=choice!,cityKey='city:'+city;
  const n:Navy=s.navy??{fleets:[],reports:[],serials:[]};
  let paid=0,grain=0;
  if(operation==='relieve'||operation==='detach'||operation==='build'){
    guard(choice!.fleetId,city);
    if(operation==='relieve'){
      paid=20;
      post.move(cityKey,null,'gold',paid);
      for(const f of blockaders(s,city,factionId))lift(n,f,week);
      note(n,week,{city,factionId},`${city} 守军出击，航道解封。`);
    }else{
      const build=operation==='build';
      if(build)check(!ctx.besiegedIds.includes(city),'siteUnavailable');
      const row=works.equipped.find(r=>r.unitId===fleetId&&r.factionId===factionId&&works.gear.some(g=>g.id===r.gearId&&g.kind==='fleet'));
      const gear=works.gear.find(g=>g.id===(build?targetId:row!.gearId))!;
      const issueId=build?canonical([o.seatId,o.intentId]):row!.issueId;
      check(!n.fleets.some(f=>f.issueId===issueId),'invalidEraEquipment');
      if(build){paid=gear.gold;post.move(cityKey,null,'gold',paid);}
      else works.equipped.splice(works.equipped.indexOf(row!),1);
      let seq=n.serials.find(a=>a.factionId===factionId);
      if(!seq){seq={factionId,last:0};n.serials.push(seq);}
      const f:Fleet={id:`fleet.${++seq.last}`,factionId,gearId:gear.id,issueId,city,strength:100,
        blockade:null,destination:null,ordered:week,sailed:-1};
      post.open(wallet(f));
      if(!portBlocked(s,city,factionId))grain=Math.min(capacity,dock.available(city,'grain'));
      if(grain)post.move(cityKey,wallet(f),'grain',grain);
      n.fleets.push(f);
      note(n,week,f,`${city} ${gear.name}成军，装粮 ${grain}。`);
    }
  }else{
    const f=n.fleets.find(f=>f.factionId===factionId&&f.id===fleetId)!;
    check(f.ordered!==week,'fleetBusy');
    switch(operation){
      case 'supply':
        grain=Math.min(capacity-food(s,f),dock.available(city,'grain'));
        post.move(cityKey,wallet(f),'grain',grain);break;
      case 'unload':
        grain=-food(s,f);post.move(wallet(f),cityKey,'grain',-grain);break;
      case 'repair':
        check(!ctx.besiegedIds.includes(city),'siteUnavailable');
        paid=dock.repairPrice(city,100-f.strength);post.move(cityKey,null,'gold',paid);f.strength=100;break;
      case 'sail':
        check(!ctx.states.attackBlocked?.(factionId,owner(w,targetId as string),week),'passageDenied');
        lift(n,f,week);f.destination=targetId as string;break;
      case 'blockade':{
        const victim=owner(w,city);
        check(!ctx.states.attackBlocked?.(factionId,victim,week),'passageDenied');
        f.blockade=victim;
        note(n,week,{city,factionId:victim},`${city} 遭敌舰封锁。`);break;
      }
      case 'lift':lift(n,f,week);break;
    }
    f.ordered=week;
    note(n,week,f,`${city} ${choice!.name}。`);
  }
  s.navy=n;
  events.push({ledger:'material',kind:'navalOrdered',data:{seatId:o.seatId,intentId:o.intentId,city,paid,grain,...o.args}});
  return -paid;
}

export function tickNavy(s:EconomyState,ctx:Context,post:Posting,events:Notice[],delta:NonNullable<Result<EconomyState>['delta']>) {
  const {phase,weekIndex:week,world:w}=ctx,n=s.navy!,works=s.works!;
  const fleets=n.fleets.toSorted(sortFleet);
  for(const f of fleets){
    const local=owner(w,f.city)===f.factionId;
    if(f.blockade&&(owner(w,f.city)!==f.blockade||ctx.states.attackBlocked?.(f.factionId,f.blockade,week)||
      !water(works,w,f.city).length))lift(n,f,week);
    if(phase==='W1'&&f.destination){
      const target=f.destination;
      if(food(s,f)>=ration&&water(works,w,f.city).includes(target)&&!portBlocked(s,f.city,f.factionId)){
        f.city=target;f.sailed=week;
        note(n,week,f,`${gearOf(works,f).name}抵达 ${target}。`);
      }else note(n,week,f,`${f.city} 水路受阻，未能出港。`);
      f.destination=null;
    }
    if(phase==='W2'&&(!local||f.sailed===week)){
      const paid=Math.min(ration,food(s,f));
      if(paid){post.move(wallet(f),null,'grain',paid);delta.food=(delta.food??0)-paid;}
      f.strength=Math.max(0,f.strength-(paid<ration?20:2));
      if(food(s,f)<ration||f.strength<minimum)lift(n,f,week);
      if(paid<ration)note(n,week,f,`${f.city} 舰队断粮，耐久降至 ${f.strength}。`);
      events.push({ledger:'material',kind:'navalUpkeep',data:{issueId:f.issueId,city:f.city,paid,strength:f.strength}});
    }
  }
  if(phase!=='W5')return;
  const engaged=new Set<Fleet>();
  const coefficients=(ctx.states as {navalCoefficients?:BattleCoefficients}).navalCoefficients??
    {baseDamagePermille:100,deadPermille:300,woundedPermille:700};
  for(const a of fleets){
    if(!a.strength||engaged.has(a))continue;
    const b=fleets.find(b=>b.strength&&!engaged.has(b)&&b.city===a.city&&b.factionId!==a.factionId&&
      !ctx.states.attackBlocked?.(a.factionId,b.factionId,week));
    if(!b)continue;
    engaged.add(a);engaged.add(b);
    const battleId=canonical(['navy',week,a.issueId,b.issueId]);
    const vessel=(f:Fleet)=>({...f,id:f.issueId,gear:gearOf(works,f)});
    const result=navalContact(battleId,vessel(a),vessel(b),coefficients);
    const lossA=a.strength-result.attacker,lossB=b.strength-result.defender;
    a.strength=result.attacker;b.strength=result.defender;
    for(const [f,enemy,loss] of [[a,b,lossA],[b,a,lossB]] as const){
      note(n,week,f,`${f.city} 海战，${gearOf(works,f).name}损失 ${loss} 耐久。`);
      if(f.strength<minimum||enemy.factionId===f.blockade&&enemy.strength>=f.strength)lift(n,f,week);
    }
    events.push({ledger:'material',kind:'navalContact',data:{battleId,city:a.city,lossA,lossB}});
  }
  for(const f of fleets)if(!f.strength){
    lift(n,f,week);
    const lost=food(s,f);
    if(lost){post.move(wallet(f),null,'grain',lost);delta.food=(delta.food??0)-lost;}
    post.close(wallet(f));
    note(n,week,f,`${f.city} ${gearOf(works,f).name}沉没，损粮 ${lost}。`);
    events.push({ledger:'material',kind:'navalLost',data:{issueId:f.issueId,lost}});
  }
  n.fleets=fleets.filter(f=>f.strength>0);
}
