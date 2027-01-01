import type { Briefing } from '../../engine/core/briefing.ts';
import type { HouseholdView } from '../../web/household.ts';
import type { Add } from './orders.ts';

export function householdOrders(b:Briefing,add:Add):void {
  const home=(b.view.domains.life as {household?:HouseholdView}|undefined)?.household;
  if(!home||!b.limit)return;
  function offer(operation:string,name:string,hint:string,personId?:string){
    add({group:'家门',name,...(personId?{nominee:personId}:{}),hint:`周令 1 · ${hint}`},h=>({...h,kind:'act',domain:'life',action:'household',
      args:personId?{operation,personId}:{operation}}));
  }
  for(const p of home.matches)offer('marry',`与${p.name}成婚`,`${p.age} 岁，已应允。仅为本局演义。`,p.personId);
  if(home.canConceive)offer('conceive','求子','十个月结后出生，年满十八方可出仕。');
  for(const p of home.adoptees)offer('adopt',`收养${p.name}`,`${p.age} 岁，已应允入嗣。原有履历与寿限不变。`,p.personId);
  for(const p of home.children){
    if(p.canTeach)offer('teach',`教习${p.name}`,'每季一次，增加宗室支持。',p.personId);
    if(p.canDesignate)offer('designate',`立${p.name}为嗣`,'改立取代旧指定，增加支持，不保证胜出。',p.personId);
  }
}
