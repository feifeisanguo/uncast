import type {TechniqueEffect} from '../../protocol/domain.ts';
import type {Border,TroopType} from '../../protocol/model.ts';
import type {Part} from '../domain/movement.ts';

// W4 only. Facts are from the live side window, never a client-supplied target list.
export interface ArtField {
  own:readonly Part[]; enemy:readonly Part[];
  morale:number; spirit:number; wounded:boolean; hurt:boolean;
  attacking:boolean; opening:boolean; tie:boolean; continuing:boolean;
  terrain:NonNullable<Border['terrain']>; distance:1|2;
}
export type Focus=TroopType|'foot'|'trained'|'green';
export function matches(part:Part,focus:Focus){
  switch(focus){
    case 'foot':return part.id==='spear'||part.id==='halberd';
    case 'trained':return part.grade==='veteran'||part.grade==='elite';
    case 'green':return part.grade==='recruit';
    default:return part.id===focus;
  }
}
export const has=(parts:readonly Part[],focus:Focus)=>parts.some(p=>p.n>0&&matches(p,focus));
const count=(parts:readonly Part[])=>parts.reduce((n,p)=>n+p.n,0);
export const fewer=(f:ArtField)=>count(f.own)<count(f.enemy);
export const cover=(f:ArtField)=>f.terrain==='forest'||f.terrain==='mountain';
export const high=(f:ArtField)=>f.morale>=80;
export const shaken=(f:ArtField)=>f.spirit<60;
export const mixed=(f:ArtField)=>f.enemy.length>1;
export const joint=(f:ArtField)=>f.own.length>1;

// Serializable modifications to the single strike matrix, not extra turns or losses.
export interface ArtMove {
  attack?:number; defense?:number; suppress?:number;
  lead?:Focus; focus?:Focus; screen?:Focus; pin?:Focus;
  pierceCover?:boolean; pierceGuard?:boolean; breakSpirit?:boolean;
  brace?:boolean; shelter?:boolean; steady?:boolean;
  rally?:number; // opening, after contact
  heart?:number; shock?:number; // round end, from both settled receipts
  trigger?:'hit'|'loss'|'win'|'unhurt'|'trade'|'repel';
}
export type ArtRule={effect:TechniqueEffect;commandCost:20|40|60;hint:string;opening:boolean;
  move:(field:ArtField)=>ArtMove};
export type Book=Record<string,ArtRule>;
function rule(effect:TechniqueEffect,opening:boolean){
  return (commandCost:ArtRule['commandCost'],hint:string,move:ArtRule['move']):ArtRule=>({effect,opening,commandCost,hint,move});
}
export const assault=rule('assault',false),first=rule('assault',true),volley=rule('volley',false),
  guard=rule('guard',true),rally=rule('rally',true);
