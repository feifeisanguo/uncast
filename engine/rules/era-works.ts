import type { Frame } from '../../protocol/domain.ts';
import type { EraData, EraGear, EraNode } from '../../protocol/era.ts';
import type { ScenarioData } from '../../protocol/plugin.ts';
import { canonical, compare } from '../core/canonical.ts';
import type { EconomyState } from './economy.ts';

export interface EraWorks {
  nodes:EraNode[];
  gear:EraGear[];
  roads:{from:string;to:string;kind:EraGear['terrain']}[];
  equipped:{unitId:string;gearId:string;factionId:string;issueId:string}[];
}

const edge=(a:string,b:string)=>canonical([a,b].sort(compare));
const copyGear=(g:EraGear):EraGear=>({...g,cities:[...g.cities]});

// Validate the linear chains before installing any faction's progress. No order
// can supply a node, price, road label or unlock flag in a historical world.
export function createWorks(world:Frame,scenario:ScenarioData,era:EraData):EraWorks {
  const chains=Map.groupBy(era.nodes,n=>n.chain);
  const ids=new Set(era.nodes.map(n=>n.id));
  if (chains.size!==6 || ids.size!==18 || era.nodes.length!==18) throw Error('invalidTechDag');
  const nodes:EraNode[]=[];
  for (const chain of [...chains.keys()].sort(compare)) {
    const rows=chains.get(chain)!;
    if (rows.length!==3) throw Error('invalidTechDag');
    let parent:string|null=null;
    for (let level=1;level<=3;level++) {
      const n:EraNode|undefined=rows.find(row=>row.requires===parent);
      if (!n) throw Error('invalidTechDag');
      if (!Number.isSafeInteger(n.cost) || n.cost<=0 || !Number.isSafeInteger(n.rate) || n.rate<=0)
        throw Error('missingStudyBasis');
      nodes.push({...n});
      parent=n.id;
    }
  }
  const cities=new Set(scenario.cities.map(c=>c.id));
  const routes=new Set(scenario.roads.map(([a,b])=>edge(a,b)));
  const roads=(scenario.roadKinds??[]).map(([from,to,kind])=>({from,to,kind}));
  for (const r of roads) if (!routes.delete(edge(r.from,r.to))) throw Error('invalidEraRoad');
  if (routes.size) throw Error('invalidEraRoad');
  const gear=era.gear.map(copyGear);
  if (new Set(gear.map(g=>g.id)).size!==gear.length) throw Error('invalidEraGear');
  for (const g of gear) {
    if (!ids.has(g.node) || !Number.isSafeInteger(g.gold) || g.gold<=0 ||
      !Number.isSafeInteger(g.training) || g.training<0 || g.training>100 ||
      !g.cities.length || g.cities.some(id=>!cities.has(id) || !world.cities.some(c=>c.id===id)) ||
      (g.kind==='fleet' && g.terrain!=='water') || (g.kind!=='fleet' && g.kind!=='special')) throw Error('invalidEraGear');
  }
  return {nodes,gear,roads,equipped:[]};
}

// The tactical reader gets detached values, never the catalogue or issuance records.
export function eraEquipment(s:unknown,unitId:string):{fleet?:EraGear;special?:EraGear} {
  const works=(s as EconomyState|undefined)?.works;
  const result:{fleet?:EraGear;special?:EraGear}={};
  if (works) for (const row of works.equipped) if (row.unitId===unitId) {
    const g=works.gear.find(item=>item.id===row.gearId);
    if (!g || result[g.kind]) throw Error('invalidEraEquipment');
    const copy=copyGear(g);
    Object.freeze(copy.cities);
    result[g.kind]=Object.freeze(copy);
  }
  return Object.freeze(result);
}

export function worksView(works:EraWorks,tech:EconomyState['tech'],visible:(unitId:string)=>boolean) {
  const progress=new Map(tech.map(t=>[t.nodeId,t]));
  const factionId=tech[0]?.factionId;
  return {
    nodes:works.nodes.map(n=>{
      const t=progress.get(n.id);
      if (!t) throw Error('invalidTechDag');
      return {...n,progress:t.progress,unlocked:t.unlockedWeek!==null,active:t.method!==null && t.unlockedWeek===null};
    }),
    gear:works.gear.map(copyGear),
    equipped:works.equipped.filter(row=>row.factionId===factionId && visible(row.unitId)).map(({unitId,gearId})=>({unitId,gearId}))
      .sort((a,b)=>compare(a.unitId,b.unitId) || compare(a.gearId,b.gearId)),
  };
}
