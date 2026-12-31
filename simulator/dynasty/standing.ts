import type { Briefing } from '../../engine/core/briefing.ts';
import { specs } from '../../protocol/domains/tactics.ts';
import type { Intent } from '../../protocol/model.ts';
import type { Choice } from '../../web/campaign.ts';

type Head=Pick<Intent,'seatId'|'intentId'|'sequence'|'weekIndex'>;
type Add=(choice:Omit<Choice,'id'>,issue:(h:Head)=>Intent)=>void;
type Template={seatId:string;unitId:string;operation:'attack'|'hold'|'technique'};
const labels={attack:'持续进攻',hold:'持续坚守',technique:'持续战法'};

// The briefing contains the last published seat view, not this week's W0 draft.
export function standingView(b:Briefing){
  const t=b.view.domains.tactics as {templates:Template[];templateLimit:number}|undefined;
  if(!Array.isArray(t?.templates)||!Number.isSafeInteger(t.templateLimit))return;
  const own=t.templates.filter(x=>x.seatId===b.view.seatId);
  const templates=new Map(own.map(x=>[x.unitId,x.operation]));
  const label=(unit:string)=>{
    const operation=templates.get(unit);
    return operation?labels[operation]:'默认维持';
  };
  return {templates,limit:t.templateLimit,label};
}

export function standingOrders(b:Briefing,add:Add){
  const view=standingView(b);
  if(!view||!b.limit)return;
  const {templates,limit}=view;
  for(const {unit:u} of b.units){
    const unit=u.id,city=u.cityId,current=templates.get(unit);
    if(!current&&templates.size>=limit)continue;
    const prefix=`当前：${view.label(unit)}。本次 ${specs.template.wal} 点。`;
    function offer(operation:'attack'|'hold'|'disable',name:string,text:string){
      add({group:'战术方针',unit,city,name,hint:prefix+text},
        h=>({...h,kind:'act',domain:'tactics',action:'template',args:{unitId:unit,operation}}));
    }
    // Unlike a new sortie, a policy may be changed during a sustained battle.
    if(u.troopCount&&u.morale){
      const terms=`核准后本周起沿用，不另扣点。临阵手令优先。方针上限 ${limit} 部。`;
      if(current!=='attack')offer('attack',labels.attack,'接战时尝试进攻，不发起出征。'+terms);
      if(current!=='hold')offer('hold',labels.hold,'接战时不主动出击，仍会受击。'+terms);
    }
    if(current)offer('disable','恢复默认','停用本部方针，释放名额。本周起无临阵手令时维持，不主动出击。');
  }
}
