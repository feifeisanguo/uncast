import type {RoadKind,ScenarioData} from '../../protocol/plugin.ts';
import {compare} from '../core/canonical.ts';
import {check,id,list,record} from './validation.ts';

function numberIn(value:unknown,min:number,max:number):asserts value is number {
  check(typeof value==='number'&&Number.isSafeInteger(value)&&!Object.is(value,-0)&&value>=min&&value<=max,'INVALID_SCENARIO_NUMBER');
}
function label(value:unknown,max=64):asserts value is string {
  check(typeof value==='string'&&value.length>0&&[...value].length<=max&&
    !/^\s|\s$|[\u0000-\u001f\u007f\u2028\u2029\uD800-\uDFFF]/u.test(value),'INVALID_SCENARIO_TEXT');
}
function unique(values:readonly unknown[]) {
  check(new Set(values).size===values.length,'DUPLICATE_SCENARIO_VALUE');
}

function endpoints(a:string,b:string):[string,string] {
  return compare(a,b)<0?[a,b]:[b,a];
}
function byRoad([a,b]:[string,string,...unknown[]],[c,d]:[string,string,...unknown[]]) {
  return compare(a,c)||compare(b,d);
}

// PLUGIN-001: no hooks, script fragments, orders or references outside this document.
export function parseScenario(raw:unknown):ScenarioData {
  record(raw,['id','title','year','month','factions','cities','roads','roadKinds']);
  const {id:key,title,year,month}=raw;
  id(key);label(title);numberIn(year,1,9999);numberIn(month,1,12);
  list(raw.factions);list(raw.cities);list(raw.roads);
  numberIn(raw.factions.length,2,64);numberIn(raw.cities.length,raw.factions.length,512);
  numberIn(raw.roads.length,raw.cities.length-1,4096);
  const factions=raw.factions.map(row=>{
    record(row,['id','name','leader','capital','color','brief','politics','playable']);
    const {id:seat,name,leader,capital,color,brief,politics,playable}=row;
    id(seat);id(capital);label(name);label(leader);label(brief,256);numberIn(politics,0,100);
    check(typeof color==='string'&&/^#[0-9a-fA-F]{6}$/.test(color)&&typeof playable==='boolean','INVALID_BANNER');
    check(playable===(seat!=='neutral'),'INVALID_GUARD');
    check(!/^(?:army|road|front)\./.test(seat),'RESERVED_SCENARIO_ID');
    return {id:seat,name,leader,capital,color,brief,politics,playable};
  });
  for(const field of ['id','name','leader','capital'] as const)unique(factions.map(f=>f[field]));
  const guards=factions.filter(f=>!f.playable);
  check(guards.length<=1,'AMBIGUOUS_GUARD');
  const cities=raw.cities.map(row=>{
    record(row,['id','name','region','populationPersons','ownerId','general','generalId','appearYear','trial']);
    const {id:city,name,region,populationPersons,ownerId,general,generalId,appearYear,trial}=row;
    id(city);label(name);label(region);label(general);
    check(/^[A-Za-z][A-Za-z0-9_-]{0,27}$/.test(city),'INVALID_CITY_ID');
    if(ownerId!==null)id(ownerId);
    check(ownerId===null?guards.length===1:factions.some(f=>f.playable&&f.id===ownerId),'INVALID_SCENARIO_OWNER');
    numberIn(populationPersons,1,100_000_000);numberIn(generalId,1,1_000_000_000);numberIn(appearYear,1,year);
    const scores=['agriculture','commerce','cityMorale','citySecurity','training','recon','terrainPrep','commandPrep'] as const;
    record(trial,[...scores,'x','y','grain','gold','cityDefense','troopType','troops','morale','battleCount']);
    numberIn(trial.x,40,1160);numberIn(trial.y,35,765);
    for(const field of scores)numberIn(trial[field],0,100);
    numberIn(trial.grain,0,1_000_000);numberIn(trial.gold,0,1_000_000);
    numberIn(trial.troops,1,1_000_000);numberIn(trial.battleCount,0,1000);
    numberIn(trial.morale,1,100);numberIn(trial.cityDefense,1,100);
    check(['spear','halberd','crossbow','cavalry'].some(t=>t===trial.troopType),'INVALID_SCENARIO_TROOP');
    return {id:city,name,region,populationPersons,ownerId,general,generalId,appearYear,
      trial:{...trial} as ScenarioData['cities'][number]['trial']};
  });
  for(const field of ['id','name','general','generalId'] as const)unique(cities.map(c=>c[field]));
  unique([...factions,...cities].map(row=>row.id));
  unique(cities.map(c=>`${c.trial.x}/${c.trial.y}`));
  for(const faction of factions){
    const capital=cities.find(c=>c.id===faction.capital);
    check(capital&&capital.ownerId===(faction.playable?faction.id:null)&&(!faction.playable||capital.general===faction.leader),'INVALID_SCENARIO_CAPITAL');
  }
  const graph=new Map(cities.map(c=>[c.id,new Set<string>()]));
  const roads=raw.roads.map((edge):[string,string]=>{
    list(edge);
    const [a,b]=edge;id(a);id(b);
    check(edge.length===2&&a!==b&&graph.has(a)&&graph.has(b)&&!graph.get(a)!.has(b),'INVALID_SCENARIO_ROAD');
    graph.get(a)!.add(b);graph.get(b)!.add(a);
    return endpoints(a,b);
  }).sort(byRoad);
  const reached=new Set([cities[0]!.id]);
  for(const city of reached)for(const other of graph.get(city)!)reached.add(other);
  check(reached.size===cities.length,'DISCONNECTED_SCENARIO');
  const scenario={id:key,title,year,month,factions,cities,roads};
  if(!Object.hasOwn(raw,'roadKinds'))return scenario;
  list(raw.roadKinds);
  check(raw.roadKinds.length===roads.length,'INVALID_SCENARIO_ROAD_COVERAGE');
  const roadKinds=raw.roadKinds.map((row):[string,string,RoadKind]=>{
    list(row);
    const [a,b,kind]=row;id(a);id(b);
    check(row.length===3&&(kind==='land'||kind==='water'||kind==='pass'||kind==='ford'),'INVALID_SCENARIO_ROAD_KIND');
    return [...endpoints(a,b),kind];
  }).sort(byRoad);
  // Exact equality to the unique road set excludes duplicates, non-edges and unknown endpoints.
  check(roadKinds.every((row,i)=>byRoad(row,roads[i]!)===0),'INVALID_SCENARIO_ROAD_COVERAGE');
  return {...scenario,roadKinds};
}
