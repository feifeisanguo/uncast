import type { Briefing } from '../../engine/core/briefing.ts';
import type { NavyView } from '../../web/navy.ts';
import type { Add } from './orders.ts';

function projection(b:Briefing){
  const navy=(b.view.domains.economy as {navy?:NavyView}|undefined)?.navy;
  if(!navy)return;
  // Naval orders using a garrison must respect the same published commitments
  // as land orders. An independent fleet is not tied to its original army.
  const choices=navy.choices.filter(c=>{
    if(!['build','detach','relieve'].includes(c.operation))return true;
    const row=b.units.find(u=>u.unit.id===c.fleetId);
    return !!row&&!row.locked&&!row.active&&!row.assault;
  });
  return {...navy,choices};
}

export function navyReport(b:Briefing):{navy?:NavyView}{
  const source=projection(b);
  if(!source)return {};
  const fleets=source.fleets.map(({id,name,city,strength,food,status,target})=>
    ({id,name,city,strength,food,status,...(target===undefined?{}:{target})}));
  const ports=source.ports.map(({city,blocked})=>({city,blocked}));
  const choices=source.choices.map(({operation,fleetId,targetId,name,hint,city})=>
    ({operation,fleetId,name,hint,city,...(targetId===undefined?{}:{targetId})}));
  const reports=source.reports.map(({week,text})=>({week,text}));
  return {navy:{fleets,ports,choices,reports}};
}

export function navyOrders(b:Briefing,add:Add):void{
  const source=projection(b);
  if(!source)return;
  for(const {operation,fleetId,targetId,name,hint,city} of source.choices){
    const args={operation,fleetId,...(targetId===undefined?{}:{targetId})};
    const unit=b.units.find(row=>row.unit.id===fleetId)?.unit.id;
    const target=targetId&&b.view.cities.some(c=>c.id===targetId)?targetId:undefined;
    add({group:'水军',fleet:fleetId,city,name,hint,...(unit?{unit}:{}),...(target?{target}:{})},
      h=>({...h,kind:'act',domain:'economy',action:'naval',args}));
  }
}
