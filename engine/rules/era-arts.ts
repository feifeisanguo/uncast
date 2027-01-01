import {bows,lines} from './arts-lines.ts';
import {champions,stratagems} from './arts-stratagems.ts';
import {drums,walls} from './arts-support.ts';
import type {ArtMove,Book} from './arts-field.ts';
import type {BattleFight,BattleOutcome} from './battle.ts';
import type {Unit} from '../../protocol/model.ts';

// Exact register text only. Never fall back to a generic strike for unknown content.
const book:Book=Object.freeze({...lines,...bows,...walls,...drums,...champions,...stratagems});
export const artNames=Object.freeze(Object.keys(book));
export function artRule(name:string){
  if(!Object.hasOwn(book,name))throw Error('UNKNOWN_ERA_ART');
  return book[name]!;
}
export function eraArtEffect(name:string){return artRule(name).effect;}

export function eraArt(name:string,aptitude:number,leadership:number,might:number) {
  const {effect,commandCost,hint,opening}=artRule(name);
  const bonus=aptitude+leadership+might;
  const powerPermille=effect==='assault'?1200+bonus:effect==='volley'?1000+bonus:0;
  const range=effect==='volley'?'弩射二；老练或精锐弩可在距离一先手列箭阵':'近距';
  return {effect,powerPermille,distance:effect==='volley'?2 as const:1 as const,commandCost,
    hint:`${range}${opening?'，限先手或同动':''}。${hint}。`,phases:opening?[1]:[1,2]};
}

// Receipt conditions read both finalized strikes (including simultaneous turns).
// No second strike, healing a routed unit, or retroactive change to the reply window.
export function settleArts(outcome:BattleOutcome,panel:BattleFight['tactical']){
  if(!panel?.attacker.move&&!panel?.defender.move)return outcome;
  const {attackerLoss:a,defenderLoss:d}=outcome;
  const left=aftermath(outcome.attackerCommandSpent?panel.attacker.move:undefined,d,a);
  const right=aftermath(outcome.defenderCommandSpent?panel.defender.move:undefined,a,d);
  const apply=(u:Unit,delta:number)=>!delta||!u.morale||!u.troopCount?u:
    {...u,morale:Math.min(100,Math.max(0,u.morale+delta))};
  return {...outcome,attackerUnit:apply(outcome.attackerUnit,left.heart-right.shock),
    defenderUnit:apply(outcome.defenderUnit,right.heart-left.shock)};
}
function aftermath(move:ArtMove|undefined,dealt:number,taken:number){
  if(!move)return {heart:0,shock:0};
  const active={hit:dealt>0,loss:taken>0,win:dealt>taken,unhurt:dealt>0&&!taken,
    trade:dealt>0&&taken>0,repel:!taken};
  return !move.trigger||active[move.trigger]?{heart:move.heart??0,shock:move.shock??0}:{heart:0,shock:0};
}
