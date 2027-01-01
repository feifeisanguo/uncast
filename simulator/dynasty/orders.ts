import type { Room } from '../../engine/core/room.ts';
import { mentorOrders } from './mentorship.ts';
import { careerOrders } from './career.ts';
import { householdOrders } from './household.ts';
import { bondsOrders } from './bonds.ts';
import { navyOrders } from './navy.ts';
import { ministerOrders } from './ministers.ts';
import { worksOrders } from './works.ts';
import { standingOrders } from './standing.ts';
import type { Briefing } from '../../engine/core/briefing.ts';
import type { GameplayRules } from '../../protocol/plugin.ts';
import type { Params } from '../../protocol/domain.ts';
import type { Intent } from '../../protocol/model.ts';
import type { Choice, Gazette, PickOrder } from '../../web/campaign.ts';

export const policies = {develop:'发展',attack:'进取',defend:'固守',transport:'转运',manual:'常规'} as const;
export type Window = NonNullable<ReturnType<Room['current']>['window']>;
export interface Catalog {deadline?:number;atlas:Gazette; names:Map<string,string>; gameplay:GameplayRules}
type Head={seatId:string;intentId:string;sequence:number;weekIndex:number};
type Issue=(h:Head,n:number)=>Intent;
export type Add=(choice:Omit<Choice,'id'>,issue:Issue,attack?:boolean)=>void;
const action=(domain:string,action:string,args:Params):Issue=>h=>({...h,kind:'act',domain,action,args});
const quantity=(max:number)=>({min:1,max,step:1,amount:Math.min(100,max)});
export function card(c:Catalog,id:string){return c.gameplay.paths?.cards.find(x=>x.id===id)?.title??'兼修';}
export function warView(b:Briefing){return b.view.domains.war as {
  transits:{unitId:string;toCityId:string}[];fronts:{unitId:string;cityId:string}[];
};}
export function tacticsView(b:Briefing){return b.view.domains.tactics as {
  commands:{unitId:string;command:number}[];
  reports:{weekIndex:number;attackerUnitId:string;targetUnitId:string;attackerLoss:number;defenderLoss:number;round:number;result:string}[];
};}
function monthly(b:Briefing,c:Catalog,add:Add){
  const labels={agriculture:'农业',commerce:'商业',recruit:'征兵',cityDefense:'城防'};
  for(const {id:city} of b.view.cities){
    for(const policy of Object.keys(policies) as (keyof typeof policies)[]){
      const rates=c.gameplay.policy![policy];
      const hint=(Object.keys(labels) as (keyof typeof labels)[]).filter(k=>rates[k]).map(k=>`${labels[k]} ${rates[k]>0?'+':''}${rates[k]}‰`).join(' · ');
      add({group:'内政',city,name:policies[policy],hint:hint||'撤销方针加成'},action('economy','policy',{cityId:city,policy}));
    }
  }
  for(const {unit:u} of b.units){
    const max=b.muster(u.id);
    if(max)add({group:'征募',city:u.cityId,unit:u.id,name:'征兵',hint:'用当地人口、金和任务信。上限按当前方针试报，月初复核。',...quantity(max)},
      (h,amount)=>({...h,kind:'recruit',unitId:u.id,amount}));
  }
  for(const f of c.atlas.factions)if(f.id!==b.view.seatId&&f.playable!==false){
    add({group:'外交',name:`与${f.name}停战`,hint:'双方同月发出才成立，单方请求不生效。'},h=>({...h,kind:'truce',targetFactionId:f.id}));
  }
}
function weekly(b:Briefing,c:Catalog,add:Add){
  const war=warView(b);
  // The public gazette can further restrict a quote, never substitute a path.
  const cities=new Set(c.atlas.cities.map(x=>x.id));
  function travel(from:string,to:string){
    const quote=b.quote(from,to);
    if(!quote)return;
    const {itinerary}=quote;
    if(!itinerary||!itinerary.cities.every((id,i,path)=>cities.has(id)&&(i===0||c.atlas.roads.some(([a,b])=>
      a===path[i-1]&&b===id||b===path[i-1]&&a===id))))return {};
    return {itinerary};
  }
  for(const src of b.view.cities)for(const dst of b.view.cities){
    if(!src.grain||src.id===dst.id)continue;
    const trip=travel(src.id,dst.id);
    if(trip)add({group:'调运',city:src.id,target:dst.id,name:'运粮',...trip,
      hint:trip.itinerary?`当前粮道 ${trip.itinerary.weeks} 周，途中可能受阻。`:'途中可能受阻。',...quantity(src.grain)},
      (h,amount)=>({...h,kind:'sendGrain',fromCityId:src.id,toCityId:dst.id,amount}));
  }
  for(const row of b.units){
    const {id:unit,cityId:city,troopCount,morale}=row.unit;
    const ref={unit,city};
    const front=war.fronts.find(f=>f.unitId===unit);
    if(front)add({...ref,group:'军务',name:'解围撤围',hint:'解除本部围城任务。',target:front.cityId},action('war','liftSiege',{unitId:unit}));
    if(row.locked)continue;
    if(row.care)add({...ref,group:'军务',name:'救治收拢',hint:'恢复有资格的离队批次，就绪后另周归队。'},h=>({...h,kind:'recover',unitId:unit}));
    if(!troopCount||!morale)continue;
    if(row.rest)add({...ref,group:'军务',name:'休整',hint:`整周休整，预计 ${row.rest} 金。`},h=>({...h,kind:'rest',unitId:unit}));
    if(row.train)add({...ref,group:'军务',name:'训练',hint:`校场整训，预计 ${row.train} 金。`+((b.view.domains.economy as {works?:unknown}).works?'本将有「训练」且本城合资格，完成后返一成（向下取整）。':'')},h=>({...h,kind:'train',unitId:unit}));
    for(const {id:target} of b.view.cities){
      const trip=travel(city,target);
      if(!trip)continue;
      add({...ref,target,...trip,group:'行军',name:'移驻',hint:'出发周不移动，抵达后可从新驻地出击。'},action('war','march',{unitId:unit,toCityId:target}));
      for(const dst of b.units.filter(x=>x.unit.cityId===target&&x.type===row.type&&x.unit.troopCount>0&&!x.locked)){
        add({...ref,target,...trip,group:'行军',name:`增援${c.names.get(dst.unit.id)}`,hint:'抵达后将同兵种兵员并入友部。'},action('war','reinforce',{unitId:unit,targetUnitId:dst.unit.id}));
      }
    }
    for(const edge of b.borders){
      const target=edge.fromCityId===city?edge.toCityId:edge.toCityId===city?edge.fromCityId:null;
      if(!target)continue;
      const control=b.controls.find(x=>x.cityId===target)!;
      const enemy=control.military||control.owner;
      if(enemy===b.view.seatId||b.peace.includes(enemy))continue;
      const enemies=b.contacts.filter(x=>x.cityId===target);
      const adjacent=edge.distance!==2;
      for(const e of enemies){
        const label=c.names.get(e.unitId)??'守军';
        const intel=`${label} · 兵力上界 ${e.strengthBand}（百人档）`;
        if(adjacent&&e.defenseKnown)add({...ref,target,group:'出征',name:`攻城 · ${label}`,hint:`${intel}。持续交战，清场后自动破门、巷战。`},
          h=>({...h,kind:'attack',attackerUnitId:unit,targetUnitId:e.unitId,assault:true,sustain:true}));
        if(adjacent||row.type==='crossbow')add({...ref,target,group:'出征',name:`袭击 · ${label}`,hint:`${intel}。仅打一轮，不占城。`},
          h=>({...h,kind:'attack',attackerUnitId:unit,targetUnitId:e.unitId,pursue:true}));
      }
      if(!adjacent)continue;
      if(!enemies.length&&c.gameplay.siege?.methods.includes('assault'))add({...ref,target,group:'出征',name:'试攻城门',hint:'未见驻军并非空城。仅在守军已清且门战条件满足时推进。'},action('war','siege',{unitId:unit,cityId:target,method:'assault'}));
      if(c.gameplay.siege?.methods.includes('blockade'))add({...ref,target,group:'围城',name:'封锁',hint:'持续围困，牵制本部；可撤围。'},action('war','siege',{unitId:unit,cityId:target,method:'blockade',encirclement:60}));
    }
  }
}
function battle(b:Briefing,c:Catalog,w:Window,add:Add){
  for(const slot of w.slots??[]){
    const {unitId:unit,targetUnitId}=slot;
    const u=b.units.find(x=>x.unit.id===unit);
    if(!u||!slot.remaining)continue;
    const target=b.contacts.find(e=>e.unitId===targetUnitId)?.cityId;
    const ref={unit,city:u.unit.cityId,group:'战术',...(target?{target}:{})};
    const enemy=c.names.get(targetUnitId)??'敌军';
    const order=(operation:string,extra:Params={})=>action('tactics','order',{unitId:unit,targetUnitId,operation,...extra});
    add({...ref,name:'进攻',hint:`对阵${enemy}，按当前距离求击。`},order('attack'),true);
    add({...ref,name:'坚守',hint:'本方不主动出击，仍会受到攻击。'},order('hold'));
    add({...ref,name:'撤离',hint:'尝试退出战斗，可能发生溃走。'},order('withdraw'));
    const catalog=c.gameplay.tactics!;
    const points=tacticsView(b).commands.find(x=>x.unitId===unit)?.command??catalog.command;
    for(const art of u.arts??[]){
      if(art.commandCost>points)continue;
      if(!w.sideWave||!art.phases.includes(w.sideWave))continue;
      add({...ref,name:`${art.source==='learned'?'师传':'本领'} · ${art.name}`,
        hint:`${art.skill} · ${art.hint}指挥消耗 ${art.commandCost}。`},
        order('technique',{techniqueId:art.id}));
    }
    for(const t of catalog.techniques){
      const range=t.range==='weapon'?(u.type==='crossbow'?2:1):t.range;
      if(t.slot!==1||t.commandCost>points||range!==1)continue;
      add({...ref,name:`战法 · 强击 ${t.powerPermille}‰`,hint:`对阵${enemy}，指挥 ${points}，消耗 ${t.commandCost}。`},order('technique',{techniqueId:t.id}));
    }
  }
}

// Only server-built alternatives can turn into intents. Indexes are local to a
// seat and one immutable window; a client never supplies identities or targets.
export function desk(b:Briefing,c:Catalog,w:Window){
  const choices:Choice[]=[], handlers=new Map<string,Issue>();
  const strikes=new Map<string,string>();
  const add:Add=(choice,issue,attack)=>{
    const id=`p${choices.length}`;
    choices.push({id,...choice});handlers.set(id,issue);
    if(attack&&choice.unit)strikes.set(choice.unit,id);
  };
  let limit=b.limit;
  const career=(b.view.domains.life as {career?:{ruling:boolean}}|undefined)?.career;
  const governing=!career||career.ruling;
  if(w.phase==='M2'){limit=32;if(governing)monthly(b,c,add);}
  if(governing&&w.phase==='W0'){
    weekly(b,c,add);
    standingOrders(b,add);
    mentorOrders(b,add);
    const life=b.view.domains.life as {nominees?:{unitId:string;personId:string;name:string;leadership:number;politics:number}[]};
    for(const nominee of life.nominees??[]){
      const row=b.units.find(r=>r.unit.id===nominee.unitId);
      if(!row||row.active||row.locked||row.assault||!row.unit.troopCount)continue;
      const {unitId:unit,personId,name,leadership,politics}=nominee;
      add({group:'任将',city:row.unit.cityId,unit,nominee:personId,name:`任 ${name} 领军`,
        hint:`统率 ${leadership} · 政治 ${politics} · 取代${c.names.get(unit)??'署理守军'}，本月限换一次，周令 1。`},
        action('life','appointGeneral',{unitId:unit,personId}));
    }
  }
  if(governing&&(w.phase==='M2'||w.phase==='W0'))worksOrders(b,add,w.phase);
  if(w.phase==='W0'){
    if(governing){ministerOrders(b,add);navyOrders(b,add);}
    if(career)careerOrders(b,add);
    householdOrders(b,add);
    bondsOrders(b,add);
  }
  if(w.phase==='W4'){limit=Math.min(w.slots?.length??0,w.slots?.[0]?.remaining??0);battle(b,c,w,add);}
  if(w.phase==='C5'){
    limit=1;
    const goal=(b.view.domains.life as {ambition?:{title:string;path:string;rank:number;required:number}}).ambition;
    for(const id of w.offer!.cardIds){
      const path=c.gameplay.paths?.cards.find(x=>x.id===id)?.path;
      const hint=goal&&goal.path===path&&goal.rank<goal.required?`志向「${goal.title}」 · ${goal.rank}/${goal.required}，封账后进阶。`:'季末由本人锁答，封账后生效。';
      add({group:'命途',name:card(c,id),hint},h=>({...h,kind:'choose',cardId:id}));
    }
  }
  function compile(picks:PickOrder[]):Intent[]{
    if(picks.length>limit||w.phase==='C5'&&picks.length!==1)throw Error('INVALID_ORDER');
    const used=new Set<string>();
    return picks.map((p,sequence)=>{
      const choice=choices.find(x=>x.id===p.id), issue=handlers.get(p.id);
      if(!choice||!issue)throw Error('INVALID_ORDER');
      // A W0 standing instruction is independent of the sortie for that unit.
      const key=choice.group==='研习'?'research':choice.group==='战术方针'?`standing.${choice.unit}`:
        choice.unit?`unit.${choice.unit}`:choice.group==='内政'?`policy.${choice.city}`:choice.id;
      const reserved=[key];
      if(choice.fleet)reserved.push('fleet.'+choice.fleet);
      if(choice.group==='生涯'||choice.group==='家门')reserved.push('personal.'+choice.group);
      if(choice.office)reserved.push(`office.${choice.office}`);
      if(choice.nominee)reserved.push(`nominee.${choice.nominee}`);
      if(choice.teacher)reserved.push(`unit.${choice.teacher}`);
      if(choice.recipient)reserved.push(`unit.${choice.recipient}`);
      for(const id of reserved){if(used.has(id))throw Error('CONFLICT');used.add(id);}
      if(choice.min===undefined?p.amount!==undefined:!Number.isSafeInteger(p.amount)||p.amount!<choice.min||p.amount!>choice.max!)throw Error('INVALID_AMOUNT');
      return issue({seatId:b.view.seatId,weekIndex:b.view.weekIndex-Number(w.phase==='C5'),intentId:`human.${w.windowId}.${sequence}`,sequence},p.amount??0);
    });
  }
  const battles=(w.slots??[]).flatMap(({unitId:unit,targetUnitId})=>{
    if(!b.units.some(x=>x.unit.id===unit))return [];
    const sight=b.contacts.find(e=>e.unitId===targetUnitId);
    const attack=strikes.get(unit);
    return [{unit,opponent:c.names.get(targetUnitId)??'敌军',
      ...(sight?{target:sight.cityId,strengthBand:sight.strengthBand}:{}),...(attack?{attack}:{}),
      command:tacticsView(b).commands.find(x=>x.unitId===unit)?.command??c.gameplay.tactics!.command}];
  });
  return {choices,limit,compile,battles};
}
