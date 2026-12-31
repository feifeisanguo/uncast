import type { Front } from './campaign.ts';

// Seat-scoped display data. Only Front.choices supplies selectable orders.
export interface WorksView {
  nodes:{id:string; name:string; chain:string; progress:number; cost:number; rate:number;
    unlocked:boolean; active:boolean; prerequisite:string|null}[];
  gear:{id:string; name:string; kind:'fleet'|'special'; terrain:string; technology:string;
    unlocked:boolean; gold:number; training:number; cities:{id:string; reason:string}[]}[];
  equipped:{unitId:string; gearId:string}[];
}

export function worksPanel(game:Front){
  const works=game.works;
  if(!works)return;
  const chains=new Map<string,WorksView['nodes']>();
  for(const node of works.nodes){
    const chain=chains.get(node.chain);
    if(chain)chain.push(node);
    else chains.set(node.chain,[node]);
  }
  const units=new Map(game.units.map(u=>[u.id,u]));
  const gear=new Map(works.gear.map(g=>[g.id,g]));
  const issued=works.equipped.flatMap(e=>{
    const unit=units.get(e.unitId),item=gear.get(e.gearId);
    return unit&&item?[{unit,item}]:[];
  });
  const study=game.choices.filter(c=>c.group==='研习');
  const arms=game.choices.filter(c=>c.group==='军备').map(c=>{
    if(!('recipient' in c)||typeof c.recipient!=='string')return c;
    const recipient=units.get(c.recipient);
    return recipient?{...c,name:`调舰 → ${recipient.name}`} : c;
  });
  return {chains,issued,study,arms,active:works.nodes.find(n=>n.active),
    completed:works.nodes.filter(n=>n.unlocked).length};
}
