// W4 border adaptation (BTL-004/007–010/016). Absent tactical facts retain aptitude B and ordinary strikes.
import type {TechniqueEffect} from '../../protocol/domain.ts';
import type {Border,Cohort,Roster,TroopType,Unit} from '../../protocol/model.ts';
import {compare} from '../core/canonical.ts';
import {matches,type ArtMove} from './arts-field.ts';

export type Grade = 'recruit'|'regular'|'veteran'|'elite';
export const combatPermille:Readonly<Record<Grade,number>> = {recruit:800,regular:1000,veteran:1100,elite:1200};
export const counterTarget:Readonly<Partial<Record<TroopType,TroopType>>> = {spear:'cavalry',cavalry:'halberd',halberd:'spear'};
export function troopTypeOf(r:Roster,c:Cohort):TroopType{return c.troopType??r.troopType;}
export function hasActiveTroopType(r:Roster,type:TroopType):boolean{
  return r.cohorts.some(c=>c.status==='active'&&troopTypeOf(r,c)===type);
}
export function activeHeadcount(r:Roster):number{return r.cohorts.reduce((n,c)=>c.status==='active'?n+c.troopCount:n,0);}
export function effectiveStats(r:Roster):{training:number;battleCount:number;troopCount:number}|null{
  const cohorts=r.cohorts.filter(c=>c.status==='active');
  const n=activeHeadcount(r);if(!n)return null;
  const N=BigInt(n);
  return {troopCount:n,training:Number(cohorts.reduce((a,c)=>a+BigInt(c.training)*BigInt(c.troopCount),0n)/N),
    battleCount:Number(cohorts.reduce((a,c)=>a+BigInt(c.battleCount)*BigInt(c.troopCount),0n)/N)};
}
// The whole-roster grade is a legacy report summary only. Combat grades each type separately.
export function gradeOf(r:Roster):Grade|null{
  const s=effectiveStats(r);if(!s)return null;
  if(s.training>=90&&s.battleCount>=3)return 'elite';
  if(s.training>=70||s.battleCount>=2)return 'veteran';
  return s.training>=40?'regular':'recruit';
}
export interface Component {id:TroopType;n:number;grade:Grade;cohorts:Cohort[]}
export function activeTroopTypes(r:Roster):TroopType[]{
  const types=new Set<TroopType>();
  for(const c of r.cohorts)if(c.status==='active')types.add(troopTypeOf(r,c));
  if(types.size>2)throw Error('TOO_MANY_TROOP_TYPES');
  return [...types].sort(compare);
}
// Freeze grades at round opening. Rebuild counts and contributing batch IDs after a hit.
export function components(r:Roster,opening?:readonly Component[]):Component[]{
  return activeTroopTypes(r).map(id=>{
    const cohorts=r.cohorts.filter(c=>c.status==='active'&&troopTypeOf(r,c)===id);
    const grade=opening?.find(p=>p.id===id)?.grade??gradeOf({...r,cohorts})!;
    return {id,n:cohorts.reduce((s,c)=>s+c.troopCount,0),grade,cohorts};
  });
}

export interface TacticalSide {
  hold?:boolean;advance?:boolean;home?:boolean;charged?:boolean;forcedMelee?:boolean;
  move?:ArtMove;arrowLine?:boolean;
  aptitude?:Partial<Record<TroopType,'S'|'A'|'B'|'C'>>;powerPermille?:number;commandCost?:number;effect?:TechniqueEffect;
}
export type Field=Pick<Border,'terrain'|'distance'>&{tactical?:{attacker:TacticalSide;defender:TacticalSide;distance:1|2}};
const sheltered=(field:Field)=>field.terrain==='forest'||field.terrain==='mountain';
const headcount=(parts:readonly Component[])=>parts.reduce((n,p)=>n+p.n,0);
export function crossbowContact(parts:readonly Component[],field:Field,side:TacticalSide={}){
  const bow=parts.find(p=>p.id==='crossbow');
  const rangeBonus=(field.terrain==='mountain'||field.terrain==='street'?1:0)+(side.home?1:0);
  if(!bow||(field.distance===2&&!side.forcedMelee))return {fit:1000,penalty:0,rangeBonus};
  const guards=parts.reduce((n,p)=>p.id==='spear'||p.id==='halberd'?n+p.n:n,0);
  const guarded=10n*BigInt(guards)>=3n*BigInt(headcount(parts)),elite=bow.grade==='elite';
  const relief=(guarded?150:0)+(elite?100:0)+(sheltered(field)?100:0)+(side.home?100:0);
  const penalty=5-(guarded?3:0)-(elite?2:0)-(sheltered(field)?1:0)-(side.home?1:0)+(side.charged?4:0);
  return {fit:1000-Math.max(100,300-relief+(side.charged?100:0)),penalty:Math.max(1,penalty),rangeBonus};
}
export function spiritDelta(parts:readonly Pick<Component,'grade'|'n'>[],delta:number):number{
  const swing={recruit:1300n,regular:1000n,veteran:delta<0?800n:1000n,elite:delta<0?700n:1000n};
  const count=parts.reduce((n,p)=>n+BigInt(p.n),0n);
  if(!count)throw Error('EMPTY_UNIT');
  const recruits=parts.reduce((n,p)=>p.grade==='recruit'?n+BigInt(p.n):n,0n);
  const mass=parts.reduce((n,p)=>n+BigInt(p.n)*swing[p.grade],0n);
  const num=BigInt(Math.abs(delta))*mass*(10n*recruits>3n*count?1200n:1000n),den=count*1000000n;
  const size=Number((num+den/2n)/den);
  return delta<0&&size?-size:size;
}
export function contactMorale(unit:Unit,parts:readonly Component[],field:Field,side?:TacticalSide):Unit{
  // Rally is an opening melee action. Apply it after contact, never revive a rout.
  const {penalty}=crossbowContact(parts,field,side);
  const rally=field.distance===1?(side?.move?.rally??0):0;
  if(!penalty&&!rally)return unit;
  const morale=side?.move?.steady?unit.morale:Math.max(0,unit.morale+spiritDelta(parts,-penalty));
  return {...unit,morale:rally&&morale?Math.min(100,morale+rally):morale};
}
export const aptitudes={S:1200,A:1100,B:1000,C:850};
function score(grade:Grade,modifier:number,fit=1000,aptitude=1000):number{
  // Round only the panel, never a contribution.
  return Number((100n*BigInt(combatPermille[grade])*BigInt(modifier)*BigInt(fit)*BigInt(aptitude)+500000000000n)/1000000000000n);
}
const high=(grade:Grade,morale:number)=>morale>=(grade==='elite'?75:80)?150:0;
const counter=(actor:TroopType,target:TroopType)=>counterTarget[actor]===target?200:0;
// Compatibility helpers for a single component; mixed attacks use the full matrix below.
export interface Panel {grade:Grade|null;combatPermille:number;attackScore:number;defenseScore:number}
export function panel(r:Roster,attacking:boolean,modifierPermille=1000):Panel{
  const grade=gradeOf(r);if(!grade)return {grade:null,combatPermille:0,attackScore:0,defenseScore:0};
  return {grade,combatPermille:combatPermille[grade],attackScore:score(grade,attacking?modifierPermille:1000),
    defenseScore:score(grade,attacking?1000:modifierPermille)};
}
export function modifierFor(r:Roster,morale:number,target:Roster,attacking:boolean):number{
  const [a,other]=components(r),[d,second]=components(target);
  if(!a||!d)return 0;
  if(other||second)throw Error('SINGLE_COMPONENT_REQUIRED');
  return 1000+high(a.grade,morale)+(attacking?counter(a.id,d.id):0);
}

// BTL-010: keep one common denominator across the (at most two) defending columns.
// The same integer weights drive BTL-011; carry changes the total, never the exposure ratio.
export function damageWeights(attackers:readonly Component[],defenders:readonly Component[],
  attackerMorale:number,defenderMorale:number,field:Field & {strikePower?:number},targetIsDefender:boolean){
  const side=targetIsDefender?field.tactical?.attacker:field.tactical?.defender;
  const target=targetIsDefender?field.tactical?.defender:field.tactical?.attacker;
  const move=side?.move,wall=target?.move;
  // Arrow lines have firing clearance, not extra map distance. Contact morale
  // and the enemy's normal melee action still apply at distance one.
  const ranged=side?.effect==='volley'||field.distance===2&&!side?.forcedMelee;
  const actors=attackers.filter(p=>!ranged||p.id==='crossbow');
  const fit=side?.arrowLine?1000:crossbowContact(attackers,field,side).fit;
  const terrain=!move?.pierceCover&&(sheltered(field)||(field.terrain==='street'&&targetIsDefender))?(wall?.shelter?400:200):0;
  const columns=defenders.map(d=>{
    const screen=wall?.screen&&matches(d,wall.screen)?450:0;
    const guard=move?.pierceGuard?Math.min(0,wall?.defense??0):(wall?.defense??0)+screen;
    const resolve=move?.breakSpirit?0:high(d.grade,defenderMorale);
    const defense=score(d.grade,1000+resolve+terrain+guard);
    const focus=move?.focus&&matches(d,move.focus)?350:0;
    let attack=0n;
    for(const a of actors){
      const lead=move?.lead&&matches(a,move.lead)?300:0;
      const pin=wall?.pin&&matches(a,wall.pin)?350:0;
      const advantage=wall?.brace?0:counter(a.id,d.id);
      const modifier=1000+high(a.grade,attackerMorale)+advantage+(ranged?200:0)+
        (move?.attack??0)+lead+focus-(wall?.suppress??0)-pin;
      const aptitude=aptitudes[side?.aptitude?.[a.id]??'B'];
      attack+=BigInt(a.n)*BigInt(score(a.grade,modifier,a.id==='crossbow'?fit:1000,aptitude));
    }
    return {id:d.id,numerator:attack*BigInt(d.n),denominator:BigInt(defense)};
  });
  const common=columns.reduce((n,c)=>n*c.denominator,1n);
  const weights=new Map(columns.map(c=>[c.id,c.numerator*(common/c.denominator)]));
  const numerator=[...weights.values()].reduce((s,w)=>s+w,0n);
  const power=field.strikePower??side?.powerPermille??1000;
  if(!Number.isSafeInteger(power)||power<0)throw Error('INVALID_DAMAGE_INPUT');
  return {weights,numerator:numerator*BigInt(power),denominator:common*BigInt(headcount(defenders))*1000n,
    contributors:actors.flatMap(p=>p.cohorts.map(c=>c.id))};
}
