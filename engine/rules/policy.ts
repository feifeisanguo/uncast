import type { City } from '../../protocol/model.ts';
import type {GameplayRules} from '../../protocol/plugin.ts';
import { specs } from '../../protocol/domains/economy.ts';
import { applyModifiers, efficiency, findRoute, produce, type Modifier } from './domain.ts';
import type { Frame } from '../../protocol/domain.ts';

export type Policy = typeof specs.policy.fields.policy[number];
export type CityPolicy = { cityId:string; policy:Policy; efficiency:number };
type Stat = 'agriculture'|'commerce'|'recruit'|'cityDefense';

// ECO-001: the protocol owns the vocabulary, the frozen provider owns the rates.
export type PolicyTable=NonNullable<GameplayRules['policy']>;
export function isPolicy(value:unknown):value is Policy {
  return specs.policy.fields.policy.some(name=>name===value);
}

// The first M4 precedes the first W0. Genesis has no passage treaties yet.
export function initialPolicies(world:Frame):CityPolicy[] {
  return world.cities.map(city=>{
    const own=new Set(world.controls.filter(c=>c.militaryControlId===city.ownerId).map(c=>c.cityId));
    const roads=world.roads.filter(r=>own.has(r.from) && own.has(r.to));
    const route=findRoute(roads,city.capitalId,city.id);
    return {cityId:city.id,policy:'manual',efficiency:efficiency(city,route,false)};
  });
}

function planFor(state:unknown,cityId:string):CityPolicy|undefined {
  if (state===undefined) return undefined;
  const plans=(state as {policies?:CityPolicy[]})?.policies;
  if (!Array.isArray(plans)) throw new RangeError('invalidPolicy');
  const matches=plans.filter(p=>p?.cityId===cityId);
  const plan=matches[0];
  if (matches.length!==1 || !plan || !isPolicy(plan.policy)) throw new RangeError('invalidPolicy');
  return plan;
}

// Only an executed action uses governance. Existing output and gate HP are not discounted.
function adjusted(base:number,plan:CityPolicy,stat:Stat,adjustments:PolicyTable|undefined):number {
  if(!adjustments)throw Error('MISSING_HOOK:M4.policy');
  const {cityId,policy}=plan;
  const modifiers:Modifier[]=[{dimension:'policy',operation:'add',valuePermille:adjustments[policy][stat],
    priority:0,declarationIndex:0,sourceId:'ECO-001',effectId:policy}];
  const target={targetId:cityId,targetStat:stat};
  if (stat!=='recruit') return applyModifiers(base,modifiers,['policy'],target);
  if (!Number.isSafeInteger(plan.efficiency) || plan.efficiency<250 || plan.efficiency>1000) throw new RangeError('INVALID_FACTOR');
  if (plan.efficiency<400) return 0;
  const dimension='governanceEfficiencyPermille';
  modifiers.push({dimension,operation:'multiply',valuePermille:plan.efficiency,priority:0,declarationIndex:1,
    sourceId:'GOV-001',effectId:'execution'});
  return applyModifiers(base,modifiers,['policy',dimension],{...target,external:{[dimension]:'governanceAction'}});
}

export function recruitCap(baseCap:number,cityId:string,state:unknown,rates?:PolicyTable):number {
  // PACK-001 also accepts a standalone technology grant without an economy domain.
  if (state && typeof state==='object' && 'tech' in state && Array.isArray(state.tech) && Object.keys(state).length===1) return baseCap;
  const plan=planFor(state,cityId);
  return plan ? adjusted(baseCap,plan,'recruit',rates) : baseCap;
}

export function defensePermille(plan:CityPolicy,rates?:PolicyTable):number {
  return adjusted(1000,plan,'cityDefense',rates);
}

export function plannedProduction(city:City,state:unknown,yieldRate:number,rates?:PolicyTable):{cityId:string;grain:number[];gold:number[]} {
  const plan=planFor(state,city.id);
  function weeks(stat:'agriculture'|'commerce') {
    const value=city[stat];
    if (!plan) return [1,2,3,4].map(week=>produce(value,yieldRate,week));
    if (!Number.isSafeInteger(value) || value<0 || value>100) throw new RangeError('INVALID_STAT');
    if (!Number.isSafeInteger(yieldRate) || yieldRate<0) throw new RangeError('INVALID_YIELD');
    const month=adjusted(value*yieldRate,plan,stat,rates);
    return [1,2,3,4].map(week=>produce(month,1,week));
  }
  return {cityId:city.id,grain:weeks('agriculture'),gold:weeks('commerce')};
}
