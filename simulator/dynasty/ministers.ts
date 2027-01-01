import type { Briefing } from '../../engine/core/briefing.ts';
import type { ministerView } from '../../engine/rules/era-ministers.ts';
import { specs } from '../../protocol/domains/life.ts';
import { officeNames } from '../../web/ministers.ts';
import type { Add } from './orders.ts';

export function ministerReport(b:Briefing){
  return (b.view.domains.life as {ministers?:ReturnType<typeof ministerView>}).ministers;
}

export function ministerOrders(b:Briefing,add:Add){
  const ministers=ministerReport(b);
  if(!ministers||!b.limit)return;
  for(const {office,current,candidates} of ministers.slots){
    const title=officeNames[office],ref={group:'重臣',city:ministers.cityId,office};
    for(const {personId,name,politics,leadership,trait,effect} of candidates){
      add({...ref,nominee:personId,name:`${current?'改任':'任命'}${name}为${title}`,
        hint:`政治 ${politics} · 统率 ${leadership} · ${trait}：${effect}。周令 ${specs.appointMinister.wal}。`},
        h=>({...h,kind:'act',domain:'life',action:'appointMinister',args:{personId,office}}));
    }
    if(current)add({...ref,name:`卸任${title} · ${current.name}`,hint:`释放职位，终止「${current.trait}」。周令 ${specs.dismissMinister.wal}。`},
      h=>({...h,kind:'act',domain:'life',action:'dismissMinister',args:{office}}));
  }
}
