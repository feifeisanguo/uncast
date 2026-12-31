import type { Briefing } from '../../engine/core/briefing.ts';
import type { worksView } from '../../engine/rules/era-works.ts';
import type { WorksView } from '../../web/works.ts';
import type { Add } from './orders.ts';

export function worksReport(b:Briefing):{works?:WorksView}{
  const economy=b.view.domains.economy as {
    works?:ReturnType<typeof worksView>;
    charges:{walletId:string;status:string;amount:number}[];
  }|undefined;
  if(!economy?.works||!b.view.cities.length)return {};
  const source=economy.works;
  const war=b.view.domains.war as {sieges:{cityId:string;active:boolean}[]}|undefined;
  // Quote only from the seat's published balances and visible reservations.
  // The open road and the actual W0 balance remain kernel checks.
  const cities=b.view.cities.map(c=>{
    const site=c.trainingSite;
    const held=economy.charges.filter(q=>q.walletId==='city:'+c.id&&q.status==='reserved').reduce((sum,q)=>sum+q.amount,0);
    const reason=war?.sieges.some(s=>s.cityId===c.id&&s.active)?'城池被围':
      !site?.region||site.level<1?'设施不足':site.damaged?'设施受损':'';
    return {id:c.id,available:c.gold-held,reason};
  });
  const nodes=source.nodes.map(({id,name,chain,progress,cost,rate,unlocked,active,requires})=>
    ({id,name,chain,progress,cost,rate,unlocked,active,prerequisite:requires}));
  const unlockedIds=new Set(nodes.filter(n=>n.unlocked).map(n=>n.id));
  const gear=source.gear.map(({id,name,kind,terrain,node,gold,training,cities:sites})=>{
    const unlocked=unlockedIds.has(node);
    const locations=cities.filter(c=>sites.includes(c.id)).map(c=>({id:c.id,
      reason:!unlocked?'尚未解锁':c.reason||(c.available<gold?'可用城金不足':'')}));
    return {id,name,kind,terrain,technology:node,unlocked,gold,training,cities:locations};
  });
  const visible=new Set(b.units.map(row=>row.unit.id));
  const equipped=source.equipped.filter(e=>visible.has(e.unitId)).map(({unitId,gearId})=>({unitId,gearId}));
  return {works:{nodes,gear,equipped}};
}

export function worksOrders(b:Briefing,add:Add,phase:'M2'|'W0'):void{
  const {works}=worksReport(b);
  if(!works)return;
  const {nodes,gear,equipped}=works;
  if(phase==='M2'){
    if(b.view.weekIndex%4!==0||nodes.some(n=>n.active))return;
    for(const n of nodes){
      if(n.unlocked||n.prerequisite!==null&&!nodes.some(p=>p.id===n.prerequisite&&p.unlocked))continue;
      add({group:'研习',name:`原研 · ${n.name}`,hint:`学力 ${n.progress}/${n.cost}，每周 +${n.rate}。全势力同时限研一项。`},
        h=>({...h,kind:'act',domain:'economy',action:'study',args:{nodeId:n.id,method:'original'}}));
    }
    return;
  }
  const ready=b.units.filter(({unit:u,locked})=>!locked&&u.troopCount>0&&u.morale>0&&b.view.cities.some(c=>c.id===u.cityId&&c.ownerId===u.ownerId));
  function slot(unitId:string,kind:'fleet'|'special'){
    return gear.find(g=>g.kind===kind&&equipped.some(e=>e.unitId===unitId&&e.gearId===g.id));
  }
  for(const {unit:{id:unit,cityId:city}} of ready){
    const ref={group:'军备',unit,city};
    for(const g of gear){
      if(!g.cities.some(c=>c.id===city&&!c.reason)||slot(unit,g.kind))continue;
      add({...ref,name:`${g.kind==='fleet'?'造船':'专兵'} · ${g.name}`,hint:`耗城金 ${g.gold}，周令 1。复核围城与通路。`},
        h=>({...h,kind:'act',domain:'economy',action:'equip',args:{cityId:city,unitId:unit,gearId:g.id}}));
    }
    const fleet=slot(unit,'fleet');
    if(!fleet)continue;
    for(const {unit:target} of ready){
      if(target.cityId!==city||target.id===unit||slot(target.id,'fleet'))continue;
      const transfer={...ref,recipient:target.id,name:`调舰 · ${fleet.name} → ${target.id}`,
        hint:`移交${fleet.name}，接收部队 ${target.troopCount} 兵。不耗城金，周令 1。`};
      add(transfer,
        h=>({...h,kind:'act',domain:'economy',action:'transferFleet',args:{unitId:unit,targetUnitId:target.id}}));
    }
  }
}
