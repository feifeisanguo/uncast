import type {Briefing} from '../../engine/core/briefing.ts';
import type {Seat} from '../../protocol/model.ts';
import type {CompiledRuleset} from '../../protocol/plugin.ts';
import type {CareerView} from '../../web/career.ts';
import type {Add} from './orders.ts';

// Unposted people have no historical address in the register. The local
// guard's seat is a common starting point for play, not a claim of birthplace.
function openings(rules:CompiledRuleset){
  const data=rules.scenario;
  if(!rules.era||!data||!rules.register)return [];
  const leaders=new Set(data.factions.filter(f=>f.playable).map(f=>f.leader));
  const local=data.cities.find(c=>c.id===data.factions.find(f=>f.id==='neutral')?.capital&&!c.ownerId)
    ??data.cities.find(c=>!c.ownerId);
  return rules.register.toSorted((a,b)=>a.id-b.id).flatMap(p=>{
    if(p.category!=='史实'||p.faction==='古武将'||p.appearYear<p.birthYear||p.appearYear>data.year||
       p.deathYear<data.year||leaders.has(p.name))return [];
    const post=data.cities.find(c=>c.generalId===p.id&&c.general===p.name&&c.appearYear<=data.year);
    const city=post??local;
    if(!city)return [];
    const binding:Seat={id:`p${p.id}`,characterId:String(p.id),controller:'human',cityId:city.id,
      factionId:city.ownerId??'neutral',politics:p.stats.politics,weeklyActionLimit:2,...(post?{role:'general' as const}:{})};
    return [{binding,name:p.name,city:city.name,role:post?'部将':'在野'}];
  });
}
export function careerRoster(rules:CompiledRuleset):{seat:string;name:string;city:string;role:string}[]{
  return openings(rules).map(({binding,name,city,role})=>({seat:binding.id,name,city,role}));
}
export function careerSeat(rules:CompiledRuleset,id:string){
  return openings(rules).find(row=>row.binding.id===id)?.binding;
}
export function careerOrders(b:Briefing,add:Add):void {
  const career=(b.view.domains.life as {career?:CareerView}|undefined)?.career;
  if(!career||!b.limit)return;
  for(const {name,hint,operation,targetId} of career.actions){
    add({group:'生涯',city:career.city,name,hint,...(operation==='move'&&targetId?{target:targetId}:{})},
      h=>({...h,kind:'act',domain:'life',action:'career',args:targetId?{operation,targetId}:{operation}}));
  }
}
