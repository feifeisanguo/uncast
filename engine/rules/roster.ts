// Batch conservation for the W4/W5 vertical slice. No catalogue metadata or random effects.
import type {Cohort, CohortStatus, Roster, TroopType, Unit} from '../../protocol/model.ts';
import {canonical,compare} from '../core/canonical.ts';
import {activeHeadcount,activeTroopTypes,components,damageWeights,gradeOf,type Component,type Field} from './formation.ts';
export {activeHeadcount,activeTroopTypes,combatPermille,counterTarget,effectiveStats,gradeOf,hasActiveTroopType,modifierFor,panel,
  troopTypeOf,type Grade,type Panel} from './formation.ts';
const statuses:CohortStatus[]=['active','wounded','captured','routed'];
const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0);
const assertInt=(n:number)=>{if(!Number.isSafeInteger(n)||n<0)throw Error('ROSTER_ARITHMETIC');return n;};
// BTL-011: cap overexposed components before ranking remainders. Batch and status
// rows use their remaining headcount as both weight and cap.
function allocate(total:number,rows:{id:string;n:number;weight?:bigint}[]):Map<string,number>{
  const result=new Map(rows.map(row=>[row.id,0]));
  let left=assertInt(total);
  let open=rows.map(({id,n,weight})=>({id,n,weight:weight??BigInt(n)})).filter(row=>row.n>0&&row.weight>0n);
  while(left>0){
    const den=open.reduce((s,row)=>s+row.weight,0n);
    if(!den)throw Error('ROSTER_ALLOCATION');
    const capped=open.filter(row=>BigInt(left)*row.weight>BigInt(row.n)*den);
    if(capped.length){
      for(const row of capped){result.set(row.id,row.n);left-=row.n;}
      open=open.filter(row=>!capped.includes(row));
      continue;
    }
    const ranked=open.map(row=>{
      const num=BigInt(left)*row.weight;
      return {id:row.id,value:Number(num/den),rem:num%den};
    }).sort((a,b)=>a.rem===b.rem?compare(a.id,b.id):a.rem>b.rem?-1:1);
    const extra=left-sum(ranked.map(row=>row.value));
    ranked.forEach((row,i)=>result.set(row.id,row.value+(i<extra?1:0)));
    break;
  }
  return result;
}
function cloneRoster(r:Roster):Roster{return {...r,cohorts:r.cohorts.map(c=>({...c}))};}
function checkCohort(r:Roster,c:Cohort){
  if(!Number.isSafeInteger(c.troopCount)||c.troopCount<=0||!statuses.includes(c.status)||
     !Number.isSafeInteger(c.training)||c.training<0||c.training>100||!Number.isSafeInteger(c.battleCount)||c.battleCount<0)throw Error('INVALID_ROSTER');
  if(r.cohorts.filter(x=>x.id===c.id).length!==1)throw Error('COHORT_ID_COLLISION');
}
function freeId(r:Roster,base:string):string{
  for(let i=0;i<=r.cohorts.length;i++){const id=i?`${base}.${i}`:base;if(!r.cohorts.some(c=>c.id===id))return id;}
  throw Error('COHORT_ID_COLLISION');
}
export function rosterTotals(r:Roster):Record<CohortStatus,number>{
  const totals={active:0,wounded:0,captured:0,routed:0};
  for(const c of r.cohorts){checkCohort(r,c);totals[c.status]+=c.troopCount;}
  for(const n of Object.values(totals))assertInt(n);return totals;
}
export function verifyRoster(unit:Unit,r:Roster):void {
  if(unit.id!==r.unitId)throw Error('ROSTER_UNIT_MISMATCH');
  const t=rosterTotals(r);
  activeTroopTypes(r); // The limit applies to the current formation, not historical wounds or exits.
  if(t.active!==unit.troopCount||t.routed!==unit.routed)throw Error('ROSTER_UNIT_SUM');
  assertInt(r.dead);
  if(unit.troopCount>0&&t.active===0)throw Error('ROSTER_UNIT_SUM');
}
export function verifyRosters(units:readonly Unit[],rosters:readonly Roster[]):void {
  const seen=new Set<string>(),cohorts=new Set<string>();
  for(const r of rosters){
    const u=units.find(x=>x.id===r.unitId);
    if(!u||seen.has(r.unitId))throw Error('ROSTER_UNIT_MISMATCH');
    verifyRoster(u,r);seen.add(r.unitId);
    for(const c of r.cohorts){if(cohorts.has(c.id))throw Error('COHORT_ID_COLLISION');cohorts.add(c.id);}
  }
}
export function rosterOf(rosters:readonly Roster[],unitId:string):Roster{
  const r=rosters.find(x=>x.unitId===unitId);if(!r)throw Error('MISSING_ROSTER');return r;
}
export interface Casualties {loss:number;dead:number;wounded:number;captured:number}
export interface SideResolution {unit:Unit;roster:Roster;loss:number}
export function allocateBattleHits(r:Roster,loss:number,weights?:ReadonlyMap<TroopType,bigint>){
  const parts=components(r);
  const perType=allocate(loss,parts.map(({id,n})=>({id,n,weight:weights?(weights.get(id)??0n):BigInt(n)})));
  const perBatch=new Map<string,number>();
  for(const p of parts)for(const [id,n] of allocate(perType.get(p.id)!,p.cohorts.map(c=>({id:c.id,n:c.troopCount}))))perBatch.set(id,n);
  return {parts,perType,perBatch};
}
// BTL-011: transfer first; the caller decides when to settle the affected batches.
export function transferLoss(unit:Unit,r:Roster,loss:number,battleId:string,deadPermille:number,woundedPermille:number,
  round?:number,weights?:ReadonlyMap<TroopType,bigint>){
  if(loss<1||loss>unit.troopCount)throw Error('CASUALTY_ALLOCATION');
  verifyRoster(unit,r);
  const {parts,perType:partLoss,perBatch:lost}=allocateBattleHits(r,loss,weights);
  if(deadPermille+woundedPermille!==1000||deadPermille<0||woundedPermille<0)throw Error('BATTLE_CASUALTY_RATES');
  // Two ordinary pools: nearest with ties to dead is the whole-hit largest remainder.
  const globalDeath=Number((BigInt(loss)*BigInt(deadPermille)+500n)/1000n);
  const globalWounded=loss-globalDeath;
  const partDeath=allocate(globalDeath,parts.map(({id})=>({id,n:partLoss.get(id)!})));
  const deathRows=new Map<string,number>();
  for(const part of parts){
    const rows=part.cohorts.map(c=>({id:c.id,n:c.troopCount}));
    const hits=lost;
    const deaths=allocate(partDeath.get(part.id)!,rows.map(({id})=>({id,n:hits.get(id)!})));
    for(const {id} of rows)deathRows.set(id,deaths.get(id)!);
  }
  const next=r.cohorts.map(c=>({...c}));const additions:Cohort[]=[],affected:string[]=[];let dead=0,wounded=0;
  for(const id of [...lost.keys()].sort(compare)){
    const n=lost.get(id)!;if(n===0)continue;const deadN=deathRows.get(id)??0,woundedN=n-deadN;
    const c=next.find(x=>x.id===id)!;
    if(c.status!=='active'||c.troopCount<n)throw Error('ROSTER_ALLOCATION');
    c.troopCount-=n;
    if(c.troopCount>0)affected.push(id);
    if(woundedN>0){
      // One hit per target/round. Use the sorted wound ordinal, not a recursively encoded
      // parent ID when a recovered batch is hit again. Only standalone receiveLoss uses the old name.
      const newId=round===undefined?freeId({...r,cohorts:[...next,...additions]},`${id}.w${battleId}`)
        :'@'+canonical(['wounded',battleId,round,unit.id,additions.length]);
      const wound:Cohort={...c,id:newId,status:'wounded',troopCount:woundedN};
      if(round!==undefined)wound.exitMorale=unit.morale;
      additions.push(wound);affected.push(newId);
    }
    dead+=deadN;wounded+=woundedN;
  }
  if(globalDeath!==dead||globalWounded!==wounded)throw Error('CASUALTY_CONSERVATION');
  const roster={...r,dead:assertInt(r.dead+dead),cohorts:[...next.filter(c=>c.troopCount>0),...additions]};
  return {unit:{...unit,troopCount:unit.troopCount-loss},roster,dead,wounded,affected};
}
export function creditBatches(r:Roster,ids:ReadonlySet<string>):Roster{
  return {...r,cohorts:r.cohorts.map(c=>ids.has(c.id)?{...c,battleCount:assertInt(c.battleCount+1)}:c)};
}
export function receiveLoss(unit:Unit,r:Roster,loss:number,battleId:string,deadPermille:number,woundedPermille:number):{unit:Unit;roster:Roster;dead:number;wounded:number}{
  const {affected,roster,...impact}=transferLoss(unit,r,loss,battleId,deadPermille,woundedPermille);
  return {...impact,roster:creditBatches(roster,new Set(affected))};
}
export interface DamageCarry {numerator:string;denominator:string}
export const zeroCarry=():DamageCarry=>({numerator:'0',denominator:'1'});
function gcd(a:bigint,b:bigint):bigint{
  while(b!==0n)[a,b]=[b,a%b];
  return a<0n?-a:a;
}
// The legacy count override is unambiguous only for a single type. W4 passes live components instead.
export function strikeDamage(attacker:Roster,defender:Roster,attackerMorale:number,defenderMorale:number,
  baseDamagePermille:number,carry:DamageCarry,actingCount=activeHeadcount(attacker)):{loss:number;carry:DamageCarry}{
  const parts=components(attacker);
  if(!actingCount)parts.length=0;
  else if(parts.length===1)parts[0]!.n=actingCount;
  else if(actingCount!==activeHeadcount(attacker))throw Error('AMBIGUOUS_ACTING_COUNT');
  const hit=formationDamage(parts,components(defender),attackerMorale,defenderMorale,baseDamagePermille,carry,{},true);
  return {loss:hit.loss,carry:hit.carry};
}
export function formationDamage(attackers:readonly Component[],defenders:readonly Component[],
  attackerMorale:number,defenderMorale:number,baseDamagePermille:number,carry:DamageCarry,
  field:Field,targetIsDefender:boolean){
  const {weights,contributors,numerator,denominator}=damageWeights(attackers,defenders,attackerMorale,defenderMorale,field,targetIsDefender);
  const cap=sum(defenders.map(p=>p.n));
  const damage=resolveDamage(BigInt(assertInt(baseDamagePermille))*numerator,1000n*denominator,cap,carry);
  return {...damage,weights,contributors};
}
function resolveDamage(rawN:bigint,rawD:bigint,cap:number,carry:DamageCarry){
  if(!cap)return {loss:0,carry:zeroCarry()};
  if(!rawN)return {loss:0,carry};
  const cn=BigInt(carry.numerator),cd=BigInt(carry.denominator);
  if(cd<=0n||2n*cn< -cd||2n*cn>=cd||gcd(cn,cd)!==1n||String(cn)!==carry.numerator||String(cd)!==carry.denominator)throw Error('INVALID_DAMAGE_CARRY');
  const num=rawN*cd+cn*rawD,den=rawD*cd;
  // Negative carry can offset a hit, but never restore troops (including at -1/2).
  const loss=num<=0n?0n:(2n*num+den)/(2n*den);
  if(loss>=BigInt(cap))return {loss:cap,carry:zeroCarry()};
  const rem=num-loss*den,divisor=gcd(rem,den);
  return {loss:Number(loss),carry:{numerator:String(rem/divisor),denominator:String(den/divisor)}};
}
export function strikeLoss(attacker:Roster,defender:Roster,attackerMorale:number,defenderMorale:number,baseDamagePermille:number,actingCount=activeHeadcount(attacker)):number{
  return strikeDamage(attacker,defender,attackerMorale,defenderMorale,baseDamagePermille,zeroCarry(),actingCount).loss;
}
export function prepareCombat(unit:Unit,r:Roster):void{verifyRoster(unit,r);if(gradeOf(r)===null)throw Error('NO_ACTIVE_TROOPS');}
// Reconcile W5 aggregate desertion/routing with the same active batches; never create people.
export function applyAttritionToRoster(before:Unit,after:Unit,original:Roster):Roster{
  verifyRoster(before,original);
  const deserted=after.deserted-before.deserted,routed=after.routed-before.routed;
  if(deserted<0||routed<0||after.troopCount!==before.troopCount-deserted-routed||before.troopCount-after.troopCount!==deserted+routed)throw Error('ROSTER_ARITHMETIC');
  let r=cloneRoster(original);
  const removeActive=(count:number,status:'gone'|'routed')=>{
    if(!count)return;
    const rows=r.cohorts.filter(c=>c.status==='active').map(c=>({id:c.id,n:c.troopCount}));
    const pieces=allocate(count,rows);const additions:Cohort[]=[];
    for(const [id,n] of pieces){
      if(!n)continue;
      const c=r.cohorts.find(x=>x.id===id)!;
      if(status==='routed'&&n===c.troopCount){c.status='routed';continue;}
      c.troopCount-=n;
      if(status==='routed')additions.push({...c,id:freeId({...r,cohorts:[...r.cohorts,...additions]},`${id}.routed`),
        status:'routed',troopCount:n});
    }
    r={...r,cohorts:[...r.cohorts.filter(c=>c.troopCount>0),...additions]};
  };
  removeActive(deserted,'gone');removeActive(routed,'routed');
  verifyRoster(after,r);return r;
}
