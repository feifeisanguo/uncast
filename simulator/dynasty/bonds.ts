import type { Briefing } from '../../engine/core/briefing.ts';
import type { BondsView } from '../../web/bonds.ts';
import type { Add } from './orders.ts';

export function bondsOrders(b:Briefing,add:Add):void {
  const journal=(b.view.domains.life as {bonds?:BondsView}|undefined)?.bonds;
  for(const {eventId,title,options} of journal?.events??[]) for(const {optionId,label,effect} of options){
    // The draft's exclusive nominee slot lets a second answer replace the first.
    add({group:'际遇',nominee:eventId,name:`${title} · ${label}`,hint:`周令 1 · ${effect}`},
      h=>({...h,kind:'act',domain:'life',action:'story',args:{eventId,optionId}}));
  }
}
